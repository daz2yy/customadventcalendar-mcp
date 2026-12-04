import {
  DEFAULT_MAIN_SITE_ORIGIN,
  DoorMediaKind,
  DoorMediaType,
  SanitizedDoorMedia,
} from "../types.js";

const ALLOWED_KINDS_BY_TYPE: Record<DoorMediaType, readonly DoorMediaKind[]> = {
  audio: ["voice", "song"],
  image: ["card"],
  video: ["video"],
};

const CONTROL_WHITESPACE_OR_BACKSLASH_RE = /[\u0000-\u001f\u007f\s\\]/;
const ENCODED_TRAVERSAL_RE = /(?:^|\/)(?:\.\.|%2e%2e|%2e\.|\.%2e)(?:\/|$)/i;
const MAX_MEDIA_URL_LENGTH = 1024;

function hasPathTraversal(pathname: string): boolean {
  if (ENCODED_TRAVERSAL_RE.test(pathname)) {
    return true;
  }
  try {
    const decoded = decodeURIComponent(pathname);
    if (/(?:^|\/)\.\.(?:\/|$)/.test(decoded) || decoded.includes("\\")) {
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

function parseOriginUrl(origin: string | undefined, fallback: string): URL {
  try {
    return new URL((origin || fallback).replace(/\/+$/, ""));
  } catch {
    return new URL(fallback);
  }
}

/**
 * Validates and normalizes a `door-body.media` asset URL (`url` or `cover_url`).
 *
 * Accepts ONLY:
 * - Relative site asset paths starting with `/_a/` (normalized to `mainSiteOrigin`), e.g. `/_a/voice.mp3`
 * - Absolute HTTPS URLs hosted on `mainSiteOrigin` under `/_a/...`
 * - Absolute HTTPS URLs hosted on an asset subdomain of `mainSiteOrigin` (e.g. `https://img.customadventcalendar.app/...`),
 *   excluding the MCP gateway subdomain (`publicOrigin`) and `/_p/` internal API paths.
 *
 * Strictly rejects external domains, lookalike domains, HTTP downgrades, `javascript:`, `data:`,
 * protocol-relative `//`, embedded credentials, non-default ports, and path traversal attempts.
 */
export function sanitizeMediaAssetUrl(
  rawUrl: unknown,
  mainSiteOrigin: string = DEFAULT_MAIN_SITE_ORIGIN,
  publicOrigin?: string,
): string | undefined {
  if (typeof rawUrl !== "string") {
    return undefined;
  }

  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_MEDIA_URL_LENGTH ||
    CONTROL_WHITESPACE_OR_BACKSLASH_RE.test(trimmed)
  ) {
    return undefined;
  }

  const mainSiteUrl = parseOriginUrl(mainSiteOrigin, DEFAULT_MAIN_SITE_ORIGIN);
  const mainHost = mainSiteUrl.hostname.toLowerCase();
  const publicHost = publicOrigin
    ? parseOriginUrl(publicOrigin, mainSiteUrl.origin).hostname.toLowerCase()
    : undefined;

  // Relative asset path: must start with "/_a/" (never protocol-relative "//")
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || !trimmed.startsWith("/_a/")) {
      return undefined;
    }
    if (hasPathTraversal(trimmed.split(/[?#]/, 1)[0] ?? trimmed)) {
      return undefined;
    }

    let resolved: URL;
    try {
      resolved = new URL(trimmed, `${mainSiteUrl.origin}/`);
    } catch {
      return undefined;
    }

    if (
      resolved.protocol !== "https:" ||
      resolved.origin !== mainSiteUrl.origin ||
      resolved.username ||
      resolved.password ||
      !resolved.pathname.startsWith("/_a/") ||
      resolved.pathname.length <= 4 ||
      hasPathTraversal(resolved.pathname)
    ) {
      return undefined;
    }

    return resolved.toString();
  }

  // Absolute URL
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "https:") {
    return undefined;
  }
  if (parsed.username || parsed.password) {
    return undefined;
  }
  if (parsed.port && parsed.port !== mainSiteUrl.port) {
    return undefined;
  }
  if (hasPathTraversal(parsed.pathname)) {
    return undefined;
  }

  const host = parsed.hostname.toLowerCase();
  if (publicHost && host === publicHost && host !== mainHost) {
    return undefined;
  }

  if (host === mainHost) {
    if (!parsed.pathname.startsWith("/_a/") || parsed.pathname.length <= 4) {
      return undefined;
    }
    return parsed.toString();
  }

  if (host.endsWith(`.${mainHost}`) && host.length > mainHost.length + 1) {
    if (parsed.pathname.length <= 1 || parsed.pathname.startsWith("/_p/")) {
      return undefined;
    }
    return parsed.toString();
  }

  return undefined;
}

export interface SanitizeDoorMediaOptions {
  mainSiteOrigin: string;
  publicOrigin?: string;
  webPlaybackUrl: string;
}

/**
 * Parses and sanitizes an optional `door-body.media` field (object or JSON string)
 * into a safe `SanitizedDoorMedia` structure for unlocked Gift Doors only.
 *
 * Returns `undefined` if `rawMedia` is absent, malformed, has an invalid `(type, kind)` pair,
 * or has an unsafe/non-site-hosted primary `url`.
 * If `cover_url` is malformed or unsafe while `url` is valid, `cover_url` is stripped cleanly.
 */
export function sanitizeDoorMedia(
  rawMedia: unknown,
  options: SanitizeDoorMediaOptions,
): SanitizedDoorMedia | undefined {
  if (rawMedia === undefined || rawMedia === null) {
    return undefined;
  }

  let candidate: unknown = rawMedia;
  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    if (!trimmed) {
      return undefined;
    }
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }

  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return undefined;
  }

  const record = candidate as Record<string, unknown>;
  if (typeof record.type !== "string" || typeof record.kind !== "string") {
    return undefined;
  }

  const rawType = record.type.trim().toLowerCase();
  const rawKind = record.kind.trim().toLowerCase();

  if (rawType !== "audio" && rawType !== "image" && rawType !== "video") {
    return undefined;
  }
  const mediaType: DoorMediaType = rawType;

  const allowedKinds = ALLOWED_KINDS_BY_TYPE[mediaType];
  if (!(allowedKinds as readonly string[]).includes(rawKind)) {
    return undefined;
  }
  const mediaKind = rawKind as DoorMediaKind;

  const url = sanitizeMediaAssetUrl(record.url, options.mainSiteOrigin, options.publicOrigin);
  if (!url) {
    return undefined;
  }

  const coverUrl =
    record.cover_url !== undefined && record.cover_url !== null && record.cover_url !== ""
      ? sanitizeMediaAssetUrl(record.cover_url, options.mainSiteOrigin, options.publicOrigin)
      : undefined;

  return {
    media_type: mediaType,
    media_kind: mediaKind,
    url,
    ...(coverUrl ? { cover_url: coverUrl } : {}),
    web_playback_url: options.webPlaybackUrl,
  };
}
