import type { LoadedImage } from "./types.js";

export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
export const MAX_IMAGE_REDIRECTS = 3;
export const DEFAULT_IMAGE_FETCH_TIMEOUT_MS = 12_000;

export type ImageFetcher = (url: string, init: RequestInit) => Promise<Response>;

export type ImageLoadErrorCode =
  | "INVALID_IMAGE_FORMAT"
  | "IMAGE_TOO_LARGE"
  | "IMAGE_DOWNLOAD_FAILED";

export type ImageLoadResult =
  | { ok: true; image: LoadedImage }
  | { ok: false; code: ImageLoadErrorCode; message: string };

export interface LoadImageOptions {
  fetcher?: ImageFetcher;
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export function detectImageMimeType(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (bytes.length >= PNG_MAGIC.length) {
    let isPng = true;
    for (let i = 0; i < PNG_MAGIC.length; i += 1) {
      if (bytes[i] !== PNG_MAGIC[i]) {
        isPng = false;
        break;
      }
    }
    if (isPng) {
      return "image/png";
    }
  }

  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  return null;
}

export function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    let piece = "";
    for (let i = 0; i < chunk.length; i += 1) {
      piece += String.fromCharCode(chunk[i]!);
    }
    binary += piece;
  }
  return btoa(binary);
}

function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast

  return false;
}

function parseIpv4Dotted(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function parseIpv6(rawHost: string): number[] | null {
  if (rawHost.includes("%")) {
    return null;
  }

  let host = rawHost.toLowerCase();
  const lastColon = host.lastIndexOf(":");
  if (lastColon !== -1 && host.slice(lastColon + 1).includes(".")) {
    const ipv4 = parseIpv4Dotted(host.slice(lastColon + 1));
    if (!ipv4) {
      return null;
    }
    const hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    host = `${host.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = host.split("::");
  if (doubleColonParts.length > 2) {
    return null;
  }

  const parseSegmentList = (segmentStr: string): number[] | null => {
    if (!segmentStr) return [];
    const parts = segmentStr.split(":");
    const result: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) {
        return null;
      }
      result.push(Number.parseInt(part, 16));
    }
    return result;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegmentList(doubleColonParts[0]!);
  const right = parseSegmentList(doubleColonParts[1]!);
  if (!left || !right) {
    return null;
  }

  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(groups: number[]): boolean {
  const g0 = groups[0]!;
  const g1 = groups[1]!;
  const g2 = groups[2]!;
  const g3 = groups[3]!;
  const g4 = groups[4]!;
  const g5 = groups[5]!;
  const g6 = groups[6]!;
  const g7 = groups[7]!;

  const allZeroPrefix6 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (allZeroPrefix6 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }

  // fc00::/7 (Unique Local Address)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (Link-Local) and fec0::/10 (Deprecated Site-Local)
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isBlockedIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
  }

  // ::/96 (IPv4-compatible IPv6)
  if (allZeroPrefix6) {
    return isBlockedIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isBlockedIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
  }

  // 2002::/16 (6to4 embedded IPv4)
  if (g0 === 0x2002) {
    return isBlockedIpv4Octets(g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff);
  }

  return false;
}

export function validateSafeHttpsUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid image URL" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Only https:// image URLs are allowed" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Embedded credentials in image URL are not allowed" };
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    return { ok: false, reason: "Only standard HTTPS port 443 is allowed" };
  }

  const rawHostname = parsed.hostname.toLowerCase();
  if (!rawHostname) {
    return { ok: false, reason: "Missing hostname in image URL" };
  }

  const unwrapped =
    rawHostname.startsWith("[") && rawHostname.endsWith("]")
      ? rawHostname.slice(1, -1)
      : rawHostname;
  const hostname = unwrapped.replace(/\.+$/, "");

  if (!hostname) {
    return { ok: false, reason: "Invalid hostname in image URL" };
  }

  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "local" ||
    hostname.endsWith(".local") ||
    hostname === "internal" ||
    hostname.endsWith(".internal") ||
    hostname === "home.arpa" ||
    hostname.endsWith(".home.arpa") ||
    hostname === "localdomain" ||
    hostname.endsWith(".localdomain") ||
    hostname === "metadata" ||
    hostname === "instance-data"
  ) {
    return { ok: false, reason: "Blocked local or internal hostname" };
  }

  if (hostname.includes(":")) {
    const ipv6Groups = parseIpv6(hostname);
    if (!ipv6Groups || isBlockedIpv6(ipv6Groups)) {
      return { ok: false, reason: "Blocked non-public IPv6 address" };
    }
    return { ok: true, url: parsed };
  }

  const ipv4 = parseIpv4Dotted(hostname);
  if (ipv4) {
    if (isBlockedIpv4Octets(ipv4[0], ipv4[1], ipv4[2], ipv4[3])) {
      return { ok: false, reason: "Blocked non-public IPv4 address" };
    }
    return { ok: true, url: parsed };
  }

  // Reject single-label numeric/hex hostnames that could encode an IP literal.
  if (/^(0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return { ok: false, reason: "Blocked numeric host literal" };
  }

  if (!hostname.includes(".")) {
    return { ok: false, reason: "Hostname must be a public FQDN" };
  }

  return { ok: true, url: parsed };
}

function decodeDataUrl(rawUrl: string, maxBytes: number): ImageLoadResult {
  const commaIdx = rawUrl.indexOf(",");
  if (commaIdx === -1) {
    return {
      ok: false,
      code: "INVALID_IMAGE_FORMAT",
      message: "Malformed image data URL",
    };
  }

  const meta = rawUrl.slice(5, commaIdx);
  const payload = rawUrl.slice(commaIdx + 1);
  const metaParts = meta.split(";").map((part) => part.trim().toLowerCase());
  const declaredMime = metaParts[0] ?? "";
  const isBase64 = metaParts.includes("base64");

  if (!isBase64) {
    return {
      ok: false,
      code: "INVALID_IMAGE_FORMAT",
      message: "Image data URL must use base64 encoding",
    };
  }

  if (
    declaredMime !== "image/png" &&
    declaredMime !== "image/jpeg" &&
    declaredMime !== "image/jpg"
  ) {
    return {
      ok: false,
      code: "INVALID_IMAGE_FORMAT",
      message: `Unsupported image data URL media type: ${declaredMime || "unknown"}`,
    };
  }

  const cleaned = payload.replace(/\s+/g, "");
  if (cleaned.length === 0 || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return {
      ok: false,
      code: "INVALID_IMAGE_FORMAT",
      message: "Corrupted base64 image payload",
    };
  }

  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  const decodedLength = (cleaned.length / 4) * 3 - padding;
  if (decodedLength > maxBytes) {
    return {
      ok: false,
      code: "IMAGE_TOO_LARGE",
      message: `Image exceeds maximum allowed size of ${maxBytes} bytes`,
    };
  }

  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    return {
      ok: false,
      code: "INVALID_IMAGE_FORMAT",
      message: "Failed to decode base64 image payload",
    };
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  const detectedMime = detectImageMimeType(bytes);
  if (!detectedMime) {
    return {
      ok: false,
      code: "INVALID_IMAGE_FORMAT",
      message: "Only valid PNG and JPEG images are supported",
    };
  }

  return {
    ok: true,
    image: {
      bytes,
      mimeType: detectedMime,
      base64: cleaned,
      dataUrl: `data:${detectedMime};base64,${cleaned}`,
    },
  };
}

async function readResponseWithSizeLimit(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; code: ImageLoadErrorCode; message: string }> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const parsedLength = Number.parseInt(contentLengthHeader.trim(), 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore stream cancellation error
      }
      return {
        ok: false,
        code: "IMAGE_TOO_LARGE",
        message: `Image exceeds maximum allowed size of ${maxBytes} bytes`,
      };
    }
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      return {
        ok: false,
        code: "IMAGE_TOO_LARGE",
        message: `Image exceeds maximum allowed size of ${maxBytes} bytes`,
      };
    }
    return { ok: true, bytes: new Uint8Array(buffer) };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancellation error
        }
        return {
          ok: false,
          code: "IMAGE_TOO_LARGE",
          message: `Image exceeds maximum allowed size of ${maxBytes} bytes`,
        };
      }
      chunks.push(value);
    }
  } catch (err) {
    return {
      ok: false,
      code: "IMAGE_DOWNLOAD_FAILED",
      message: `Failed to read image response stream: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, bytes };
}

export async function loadImage(
  imageUrl: string,
  options?: LoadImageOptions,
): Promise<ImageLoadResult> {
  const trimmed = imageUrl.trim();
  const maxBytes = options?.maxBytes ?? MAX_IMAGE_BYTES;
  const maxRedirects = options?.maxRedirects ?? MAX_IMAGE_REDIRECTS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_IMAGE_FETCH_TIMEOUT_MS;
  const fetcher: ImageFetcher =
    options?.fetcher ?? ((url, init) => fetch(url, init));

  if (trimmed.toLowerCase().startsWith("data:")) {
    return decodeDataUrl(trimmed, maxBytes);
  }

  const initialCheck = validateSafeHttpsUrl(trimmed);
  if (!initialCheck.ok) {
    return {
      ok: false,
      code: "IMAGE_DOWNLOAD_FAILED",
      message: initialCheck.reason,
    };
  }

  let currentUrl = initialCheck.url.toString();

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    let response: Response;
    try {
      response = await fetcher(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: {
          accept: "image/png, image/jpeg;q=0.9, */*;q=0.1",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return {
        ok: false,
        code: "IMAGE_DOWNLOAD_FAILED",
        message: `Failed to fetch image URL: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore stream cancellation error
      }

      if (redirectCount >= maxRedirects) {
        return {
          ok: false,
          code: "IMAGE_DOWNLOAD_FAILED",
          message: `Exceeded maximum of ${maxRedirects} redirects`,
        };
      }

      const location = response.headers.get("location");
      if (!location) {
        return {
          ok: false,
          code: "IMAGE_DOWNLOAD_FAILED",
          message: "Redirect response missing Location header",
        };
      }

      let resolvedNext: string;
      try {
        resolvedNext = new URL(location, currentUrl).toString();
      } catch {
        return {
          ok: false,
          code: "IMAGE_DOWNLOAD_FAILED",
          message: "Invalid redirect Location URL",
        };
      }

      const nextCheck = validateSafeHttpsUrl(resolvedNext);
      if (!nextCheck.ok) {
        return {
          ok: false,
          code: "IMAGE_DOWNLOAD_FAILED",
          message: `Redirect target blocked: ${nextCheck.reason}`,
        };
      }

      currentUrl = nextCheck.url.toString();
      continue;
    }

    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore stream cancellation error
      }
      return {
        ok: false,
        code: "IMAGE_DOWNLOAD_FAILED",
        message: `Upstream image host returned HTTP ${response.status}`,
      };
    }

    const readResult = await readResponseWithSizeLimit(response, maxBytes);
    if (!readResult.ok) {
      return readResult;
    }

    const detectedMime = detectImageMimeType(readResult.bytes);
    if (!detectedMime) {
      return {
        ok: false,
        code: "INVALID_IMAGE_FORMAT",
        message: "Downloaded resource is not a valid PNG or JPEG image",
      };
    }

    const base64 = encodeBase64(readResult.bytes);
    return {
      ok: true,
      image: {
        bytes: readResult.bytes,
        mimeType: detectedMime,
        base64,
        dataUrl: `data:${detectedMime};base64,${base64}`,
      },
    };
  }

  return {
    ok: false,
    code: "IMAGE_DOWNLOAD_FAILED",
    message: "Failed to resolve image URL",
  };
}
