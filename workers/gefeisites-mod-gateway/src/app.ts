import { loadImage, type ImageFetcher } from "./imageLoader.js";
import {
  ALL_TEXT_CATEGORIES,
  BoundedLruCache,
  ProviderUnavailableError,
  type ImageInferenceRecord,
  type InferenceRecord,
  type ModerationProvider,
  type TextInferenceRecord,
  type TextModerationCategory,
} from "./types.js";
import {
  buildTextModerationData,
  evaluateLexicalGuardrail,
} from "./workersAiProvider.js";

export const SERVICE_NAME = "gefeisites-mod-gateway";
export const MAX_TEXT_LENGTH = 20_000;
export const DEFAULT_TEXT_THRESHOLD = 0.3;
export const DEFAULT_IMAGE_THRESHOLD = 0.5;
export const DEFAULT_CACHE_MAX_ENTRIES = 500;
export const VIRTUAL_CREDITS_BALANCE = 999_999;

const ALLOWED_TEXT_CATEGORY_SET = new Set<string>(ALL_TEXT_CATEGORIES);

export interface ModGatewayDeps {
  provider: ModerationProvider;
  authToken?: string;
  imageFetcher?: ImageFetcher;
  maxImageBytes?: number;
  maxCacheEntries?: number;
  inferenceCache?: BoundedLruCache<InferenceRecord>;
  idempotencyCache?: BoundedLruCache<InferenceRecord>;
  generateId?: () => string;
}

export interface ModGatewayApp {
  fetch(request: Request): Promise<Response>;
}

const textEncoder = new TextEncoder();

export function timingSafeEqualString(a: string, b: string): boolean {
  const aBytes = textEncoder.encode(a);
  const bBytes = textEncoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return jsonResponse({ error: { code, message } }, status);
}

function defaultGenerateId(): string {
  return `inf_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
}

function parseThreshold(
  raw: unknown,
  defaultValue: number,
): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined) {
    return { ok: true, value: defaultValue };
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0.01 || raw > 0.99) {
    return {
      ok: false,
      message: "threshold must be a finite number between 0.01 and 0.99",
    };
  }
  return { ok: true, value: raw };
}

function parseCategories(
  raw: unknown,
): { ok: true; value: TextModerationCategory[] } | { ok: false; message: string } {
  if (raw === undefined) {
    return { ok: true, value: [...ALL_TEXT_CATEGORIES] };
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      message: `categories must be a non-empty array of: ${ALL_TEXT_CATEGORIES.join(", ")}`,
    };
  }

  const seen = new Set<TextModerationCategory>();
  const result: TextModerationCategory[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !ALLOWED_TEXT_CATEGORY_SET.has(item)) {
      return {
        ok: false,
        message: `Unsupported moderation category: ${String(item)}`,
      };
    }
    const cat = item as TextModerationCategory;
    if (!seen.has(cat)) {
      seen.add(cat);
      result.push(cat);
    }
  }
  return { ok: true, value: result };
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) {
    return null;
  }
  const match = /^Bearer[ \t]+(.+)$/i.exec(header.trim());
  if (!match || !match[1]) {
    return null;
  }
  return match[1].trim();
}

export function createModGatewayApp(deps: ModGatewayDeps): ModGatewayApp {
  const maxEntries = deps.maxCacheEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
  const inferenceCache = deps.inferenceCache ?? new BoundedLruCache<InferenceRecord>(maxEntries);
  const idempotencyCache = deps.idempotencyCache ?? new BoundedLruCache<InferenceRecord>(maxEntries);
  const generateId = deps.generateId ?? defaultGenerateId;

  function saveInference(record: InferenceRecord, idempotencyKey: string | null): void {
    inferenceCache.set(record.id, record);
    if (idempotencyKey) {
      idempotencyCache.set(idempotencyKey, record);
    }
  }

  async function handleTextModeration(
    rawInput: unknown,
    idempotencyKey: string | null,
  ): Promise<Response> {
    if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
      return errorResponse(400, "invalid_request", "input must be a JSON object");
    }

    const inputObj = rawInput as Record<string, unknown>;
    if (typeof inputObj.text !== "string" || inputObj.text.trim().length === 0) {
      return errorResponse(400, "invalid_request", "input.text must be a non-empty string");
    }

    const thresholdResult = parseThreshold(inputObj.threshold, DEFAULT_TEXT_THRESHOLD);
    if (!thresholdResult.ok) {
      return errorResponse(400, "invalid_request", thresholdResult.message);
    }

    const categoriesResult = parseCategories(inputObj.categories);
    if (!categoriesResult.ok) {
      return errorResponse(400, "invalid_request", categoriesResult.message);
    }

    const text = inputObj.text.slice(0, MAX_TEXT_LENGTH);
    const threshold = thresholdResult.value;
    const categories = categoriesResult.value;

    const lexicalHits = evaluateLexicalGuardrail(text, categories);
    let data;
    if (lexicalHits.size > 0) {
      data = buildTextModerationData(categories, lexicalHits, threshold, 0.99);
    } else {
      try {
        data = await deps.provider.moderateText({ text, threshold, categories });
      } catch (err) {
        const message =
          err instanceof ProviderUnavailableError
            ? err.message
            : `Text moderation provider failed: ${err instanceof Error ? err.message : String(err)}`;
        return errorResponse(502, "PROVIDER_UNAVAILABLE", message);
      }
    }

    if (!data || typeof data.flagged !== "boolean") {
      return errorResponse(
        502,
        "PROVIDER_UNAVAILABLE",
        "Text moderation provider returned an invalid verdict",
      );
    }

    const record: TextInferenceRecord = {
      id: generateId(),
      object: "inference",
      model: "text-nsfw-filter",
      endpoint: "text-moderation",
      provider: "seeapi",
      status: "succeeded",
      result: {
        type: "json",
        data,
      },
      error: null,
    };

    saveInference(record, idempotencyKey);
    return jsonResponse(record, 200);
  }

  async function handleImageModeration(
    rawInput: unknown,
    idempotencyKey: string | null,
  ): Promise<Response> {
    if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
      return errorResponse(400, "invalid_request", "input must be a JSON object");
    }

    const inputObj = rawInput as Record<string, unknown>;
    if (typeof inputObj.image_url !== "string" || inputObj.image_url.trim().length === 0) {
      return errorResponse(400, "invalid_request", "input.image_url must be a non-empty string");
    }

    const thresholdResult = parseThreshold(inputObj.threshold, DEFAULT_IMAGE_THRESHOLD);
    if (!thresholdResult.ok) {
      return errorResponse(400, "invalid_request", thresholdResult.message);
    }

    if (
      inputObj.strict_special_care !== undefined &&
      typeof inputObj.strict_special_care !== "boolean"
    ) {
      return errorResponse(400, "invalid_request", "strict_special_care must be a boolean");
    }

    const threshold = thresholdResult.value;
    const strictSpecialCare =
      inputObj.strict_special_care === undefined ? true : inputObj.strict_special_care;

    const loaded = await loadImage(inputObj.image_url, {
      fetcher: deps.imageFetcher,
      maxBytes: deps.maxImageBytes,
    });

    if (!loaded.ok) {
      const failedRecord: ImageInferenceRecord = {
        id: generateId(),
        object: "inference",
        model: "nsfw-filter-2",
        endpoint: "image-moderation",
        provider: "seeapi",
        status: "failed",
        consumed_credits: 0,
        result: null,
        error: {
          code: loaded.code,
          message: loaded.message,
        },
      };
      saveInference(failedRecord, idempotencyKey);
      return jsonResponse(failedRecord, 200);
    }

    let data;
    try {
      data = await deps.provider.moderateImage({
        image: loaded.image,
        threshold,
        strictSpecialCare,
      });
    } catch (err) {
      const message =
        err instanceof ProviderUnavailableError
          ? err.message
          : `Image moderation provider failed: ${err instanceof Error ? err.message : String(err)}`;
      return errorResponse(502, "PROVIDER_UNAVAILABLE", message);
    }

    if (
      !data ||
      typeof data.flagged !== "boolean" ||
      !data.categories ||
      !Array.isArray(data.categories.nsfw) ||
      !Array.isArray(data.categories.special_care)
    ) {
      return errorResponse(
        502,
        "PROVIDER_UNAVAILABLE",
        "Image moderation provider returned an invalid verdict",
      );
    }

    const record: ImageInferenceRecord = {
      id: generateId(),
      object: "inference",
      model: "nsfw-filter-2",
      endpoint: "image-moderation",
      provider: "seeapi",
      status: "succeeded",
      consumed_credits: 0,
      result: {
        type: "json",
        data,
      },
      error: null,
    };

    saveInference(record, idempotencyKey);
    return jsonResponse(record, 200);
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const pathname = url.pathname.replace(/\/+$/, "") || "/";
      const method = request.method.toUpperCase();

      if (pathname === "/healthz") {
        if (method !== "GET") {
          return errorResponse(405, "method_not_allowed", "Method not allowed");
        }
        return jsonResponse({ ok: true, service: SERVICE_NAME }, 200);
      }

      if (pathname === "/v1" || pathname.startsWith("/v1/")) {
        const configuredToken = deps.authToken?.trim() ?? "";
        if (!configuredToken) {
          return errorResponse(
            503,
            "not_configured",
            "MOD_GATEWAY_TOKEN is not configured",
          );
        }

        const providedToken = extractBearerToken(request);
        if (!providedToken || !timingSafeEqualString(providedToken, configuredToken)) {
          return errorResponse(
            401,
            "unauthorized",
            "Invalid or missing bearer token",
          );
        }

        if (pathname === "/v1/credits") {
          if (method !== "GET") {
            return errorResponse(405, "method_not_allowed", "Method not allowed");
          }
          return jsonResponse(
            {
              total_credit: VIRTUAL_CREDITS_BALANCE,
              credits: VIRTUAL_CREDITS_BALANCE,
            },
            200,
          );
        }

        if (pathname === "/v1/inferences") {
          if (method !== "POST") {
            return errorResponse(405, "method_not_allowed", "Method not allowed");
          }

          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return errorResponse(400, "invalid_request", "Invalid JSON body");
          }

          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return errorResponse(400, "invalid_request", "Request body must be a JSON object");
          }

          const rawIdem = request.headers.get("idempotency-key")?.trim() ?? "";
          const idempotencyKey = rawIdem.length > 0 ? rawIdem.slice(0, 256) : null;
          if (idempotencyKey) {
            const cached = idempotencyCache.get(idempotencyKey);
            if (cached) {
              return jsonResponse(cached, 200);
            }
          }

          const payload = body as Record<string, unknown>;
          const model = payload.model;
          const endpoint = payload.endpoint;

          if (model === "text-nsfw-filter" && endpoint === "text-moderation") {
            return handleTextModeration(payload.input, idempotencyKey);
          }

          if (model === "nsfw-filter-2" && endpoint === "image-moderation") {
            return handleImageModeration(payload.input, idempotencyKey);
          }

          return errorResponse(
            400,
            "unsupported_model",
            `Unsupported model/endpoint combination: ${String(model ?? "")} / ${String(endpoint ?? "")}`,
          );
        }

        if (pathname.startsWith("/v1/inferences/")) {
          if (method !== "GET") {
            return errorResponse(405, "method_not_allowed", "Method not allowed");
          }

          const rawId = pathname.slice("/v1/inferences/".length);
          if (!rawId || rawId.includes("/")) {
            return errorResponse(404, "not_found", "Inference not found");
          }

          let id: string;
          try {
            id = decodeURIComponent(rawId);
          } catch {
            return errorResponse(400, "invalid_request", "Malformed inference ID");
          }

          const found = inferenceCache.get(id);
          if (!found) {
            return errorResponse(404, "not_found", "Inference not found");
          }
          return jsonResponse(found, 200);
        }
      }

      return errorResponse(404, "not_found", "Not found");
    },
  };
}
