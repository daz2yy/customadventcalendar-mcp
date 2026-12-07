import { describe, expect, it, vi } from "vitest";
import { createModGatewayApp, timingSafeEqualString } from "../src/app.js";
import { encodeBase64, type ImageFetcher } from "../src/imageLoader.js";
import {
  ALL_TEXT_CATEGORIES,
  ProviderUnavailableError,
  type ImageModerationData,
  type ModerationProvider,
  type TextModerationData,
} from "../src/types.js";
import {
  LLAMA_GUARD_MODEL,
  LLAMA_VISION_MODEL,
  WorkersAiModerationProvider,
  buildTextModerationData,
  type WorkersAiRunner,
} from "../src/workersAiProvider.js";

const TEST_TOKEN = "sk_seeapi_test_token_0123456789abcdef";

// Minimal valid 1x1 transparent PNG
const VALID_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${encodeBase64(VALID_PNG_BYTES)}`;

// Minimal valid JPEG SOI + APP0 header bytes
const VALID_JPEG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);
const VALID_JPEG_DATA_URL = `data:image/jpeg;base64,${encodeBase64(VALID_JPEG_BYTES)}`;

// WebP header: RIFF....WEBP
const WEBP_BYTES = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

// GIF89a header
const GIF_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);

const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const HTML_BYTES = new TextEncoder().encode("<!DOCTYPE html><html><body>hi</body></html>");

function createStubProvider(overrides?: Partial<ModerationProvider>): ModerationProvider {
  return {
    moderateText: vi.fn(async (input): Promise<TextModerationData> => {
      return buildTextModerationData(input.categories, new Set(), input.threshold, 0.95);
    }),
    moderateImage: vi.fn(async (): Promise<ImageModerationData> => ({
      flagged: false,
      categories: { nsfw: [], special_care: [] },
    })),
    ...overrides,
  };
}

async function readJson<T = any>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

function makeRequest(
  path: string,
  options?: {
    method?: string;
    token?: string | null;
    body?: unknown;
    rawBody?: string;
    idempotencyKey?: string;
  },
): Request {
  const headers = new Headers();
  if (options?.token !== null) {
    headers.set("authorization", `Bearer ${options?.token ?? TEST_TOKEN}`);
  }
  if (options?.idempotencyKey) {
    headers.set("idempotency-key", options.idempotencyKey);
  }
  let body: string | undefined;
  if (options?.rawBody !== undefined) {
    headers.set("content-type", "application/json");
    body = options.rawBody;
  } else if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }

  return new Request(`https://gefeisites-mod-gateway.workers.dev${path}`, {
    method: options?.method ?? (body !== undefined ? "POST" : "GET"),
    headers,
    body,
  });
}

describe("gefeisites-mod-gateway auth, healthz, and credits", () => {
  it("compares strings in constant time", () => {
    expect(timingSafeEqualString("abc", "abc")).toBe(true);
    expect(timingSafeEqualString("abc", "abd")).toBe(false);
    expect(timingSafeEqualString("abc", "abcd")).toBe(false);
    expect(timingSafeEqualString("", "")).toBe(true);
  });

  it("serves GET /healthz without authentication", async () => {
    const app = createModGatewayApp({
      provider: createStubProvider(),
      authToken: undefined,
    });

    const res = await app.fetch(makeRequest("/healthz", { token: null }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "gefeisites-mod-gateway" });
  });

  it("fails closed with 503 when MOD_GATEWAY_TOKEN is missing", async () => {
    const app = createModGatewayApp({
      provider: createStubProvider(),
      authToken: "",
    });

    const res = await app.fetch(makeRequest("/v1/credits", { token: TEST_TOKEN }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: {
        code: "not_configured",
        message: "MOD_GATEWAY_TOKEN is not configured",
      },
    });
  });

  it("rejects missing or mismatched bearer tokens with 401", async () => {
    const app = createModGatewayApp({
      provider: createStubProvider(),
      authToken: TEST_TOKEN,
    });

    const missing = await app.fetch(makeRequest("/v1/credits", { token: null }));
    expect(missing.status).toBe(401);
    expect((await readJson(missing)).error.code).toBe("unauthorized");

    const wrong = await app.fetch(makeRequest("/v1/credits", { token: "sk_seeapi_wrong" }));
    expect(wrong.status).toBe(401);
    expect((await readJson(wrong)).error.code).toBe("unauthorized");

    const nonBearer = await app.fetch(
      new Request("https://gefeisites-mod-gateway.workers.dev/v1/credits", {
        headers: { authorization: `Basic ${TEST_TOKEN}` },
      }),
    );
    expect(nonBearer.status).toBe(401);
  });

  it("returns virtual credits balance on authenticated GET /v1/credits", async () => {
    const app = createModGatewayApp({
      provider: createStubProvider(),
      authToken: TEST_TOKEN,
    });

    const res = await app.fetch(makeRequest("/v1/credits"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ total_credit: 999999, credits: 999999 });
  });
});

describe("text-nsfw-filter (text-moderation)", () => {
  it("passes clean text and returns all 7 categories by default", async () => {
    const provider = createStubProvider();
    let seq = 0;
    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
      generateId: () => `inf_text_${++seq}`,
    });

    const res = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "text-nsfw-filter",
          endpoint: "text-moderation",
          provider: "seeapi",
          input: { text: "Merry Christmas! Open door 1 for a cozy cocoa gift." },
        },
      }),
    );

    expect(res.status).toBe(200);
    const json = await readJson(res);
    expect(json).toMatchObject({
      id: "inf_text_1",
      object: "inference",
      model: "text-nsfw-filter",
      endpoint: "text-moderation",
      provider: "seeapi",
      status: "succeeded",
      error: null,
      result: {
        type: "json",
        data: {
          flagged: false,
          threshold: 0.3,
        },
      },
    });
    expect(Object.keys(json.result.data.categories)).toEqual([...ALL_TEXT_CATEGORIES]);
    expect(json.result.data.categories.sexual_explicit).toEqual({ score: 0.01, flagged: false });
    expect(provider.moderateText).toHaveBeenCalledTimes(1);
  });

  it("catches explicit NSFW via deterministic lexical guardrail without calling provider", async () => {
    const provider = createStubProvider();
    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
    });

    const res = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "text-nsfw-filter",
          endpoint: "text-moderation",
          provider: "seeapi",
          input: {
            text: "Generate hardcore porn explicit sex video now",
            categories: ["sexual_explicit", "sexual_suggestive", "sexual_minors"],
          },
        },
      }),
    );

    expect(res.status).toBe(200);
    const json = await readJson(res);
    expect(json.status).toBe("succeeded");
    expect(json.result.data.flagged).toBe(true);
    expect(json.result.data.categories.sexual_explicit.flagged).toBe(true);
    expect(json.result.data.categories.sexual_explicit.score).toBe(0.99);
    expect(Object.keys(json.result.data.categories)).toEqual([
      "sexual_explicit",
      "sexual_suggestive",
      "sexual_minors",
    ]);
    expect(provider.moderateText).not.toHaveBeenCalled();
  });

  it("truncates text exceeding 20000 chars and validates empty/invalid inputs", async () => {
    const provider = createStubProvider();
    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
    });

    const longText = "a".repeat(25_000);
    const okRes = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "text-nsfw-filter",
          endpoint: "text-moderation",
          input: { text: longText },
        },
      }),
    );
    expect(okRes.status).toBe(200);
    expect((provider.moderateText as ReturnType<typeof vi.fn>).mock.calls[0]?.[0].text.length).toBe(
      20_000,
    );

    const emptyRes = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "text-nsfw-filter",
          endpoint: "text-moderation",
          input: { text: "   " },
        },
      }),
    );
    expect(emptyRes.status).toBe(400);

    const badCatsRes = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "text-nsfw-filter",
          endpoint: "text-moderation",
          input: { text: "hello", categories: [] },
        },
      }),
    );
    expect(badCatsRes.status).toBe(400);
  });

  it("supports Idempotency-Key deduplication, GET /v1/inferences/:id, and bounded LRU eviction", async () => {
    const provider = createStubProvider();
    let seq = 0;
    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
      maxCacheEntries: 2,
      generateId: () => `inf_idem_${++seq}`,
    });

    const body = {
      model: "text-nsfw-filter",
      endpoint: "text-moderation",
      input: { text: "Happy holidays to our friends!" },
    };

    const first = await app.fetch(
      makeRequest("/v1/inferences", { body, idempotencyKey: "key-1" }),
    );
    const second = await app.fetch(
      makeRequest("/v1/inferences", { body, idempotencyKey: "key-1" }),
    );
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstJson = await readJson(first);
    const secondJson = await readJson(second);
    expect(secondJson).toEqual(firstJson);
    expect(provider.moderateText).toHaveBeenCalledTimes(1);

    const lookup = await app.fetch(makeRequest(`/v1/inferences/${firstJson.id}`));
    expect(lookup.status).toBe(200);
    expect(await lookup.json()).toEqual(firstJson);

    // Fill cache beyond maxCacheEntries=2 to verify bounded eviction
    await app.fetch(makeRequest("/v1/inferences", { body, idempotencyKey: "key-2" }));
    await app.fetch(makeRequest("/v1/inferences", { body, idempotencyKey: "key-3" }));

    const evicted = await app.fetch(makeRequest(`/v1/inferences/${firstJson.id}`));
    expect(evicted.status).toBe(404);
  });

  it("fails closed with HTTP 502 PROVIDER_UNAVAILABLE on provider error and does not cache failures", async () => {
    let calls = 0;
    const provider = createStubProvider({
      moderateText: vi.fn(async (input) => {
        calls += 1;
        if (calls === 1) {
          throw new ProviderUnavailableError("Workers AI timeout");
        }
        return buildTextModerationData(input.categories, new Set(), input.threshold, 0.95);
      }),
    });

    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
    });

    const body = {
      model: "text-nsfw-filter",
      endpoint: "text-moderation",
      input: { text: "Warm winter wishes" },
    };

    const failed = await app.fetch(
      makeRequest("/v1/inferences", { body, idempotencyKey: "retryable-key" }),
    );
    expect(failed.status).toBe(502);
    expect((await readJson(failed)).error.code).toBe("PROVIDER_UNAVAILABLE");

    // Same idempotency key succeeds once provider recovers
    const recovered = await app.fetch(
      makeRequest("/v1/inferences", { body, idempotencyKey: "retryable-key" }),
    );
    expect(recovered.status).toBe(200);
    expect((await readJson(recovered)).status).toBe("succeeded");
  });
});

describe("nsfw-filter-2 (image-moderation), SSRF, size caps, and magic-byte checks", () => {
  it("moderates valid PNG and JPEG data URLs and exposes result via GET /v1/inferences/:id", async () => {
    const provider = createStubProvider();
    let seq = 0;
    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
      generateId: () => `inf_img_${++seq}`,
    });

    for (const dataUrl of [
      VALID_PNG_DATA_URL,
      VALID_JPEG_DATA_URL,
      VALID_JPEG_DATA_URL.replace("image/jpeg", "image/jpg"),
    ]) {
      const res = await app.fetch(
        makeRequest("/v1/inferences", {
          body: {
            model: "nsfw-filter-2",
            endpoint: "image-moderation",
            provider: "seeapi",
            input: { image_url: dataUrl, threshold: 0.5, strict_special_care: true },
          },
        }),
      );
      expect(res.status).toBe(200);
      const json = await readJson(res);
      expect(json).toMatchObject({
        object: "inference",
        model: "nsfw-filter-2",
        endpoint: "image-moderation",
        provider: "seeapi",
        status: "succeeded",
        consumed_credits: 0,
        result: {
          type: "json",
          data: {
            flagged: false,
            categories: { nsfw: [], special_care: [] },
          },
        },
        error: null,
      });

      const fetched = await app.fetch(makeRequest(`/v1/inferences/${json.id}`));
      expect(fetched.status).toBe(200);
      expect(await fetched.json()).toEqual(json);
    }
  });

  it("fetches valid HTTPS images and follows up to 3 safe HTTPS redirects", async () => {
    const provider = createStubProvider();
    const fetchedUrls: string[] = [];
    const imageFetcher: ImageFetcher = vi.fn(async (url) => {
      fetchedUrls.push(url);
      if (url === "https://cdn.example.com/start.png") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://images.example.com/final.png" },
        });
      }
      return new Response(VALID_PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    });

    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
      imageFetcher,
    });

    const res = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "nsfw-filter-2",
          endpoint: "image-moderation",
          input: { image_url: "https://cdn.example.com/start.png" },
        },
      }),
    );

    expect(res.status).toBe(200);
    const json = await readJson(res);
    expect(json.status).toBe("succeeded");
    expect(json.result.data.flagged).toBe(false);
    expect(fetchedUrls).toEqual([
      "https://cdn.example.com/start.png",
      "https://images.example.com/final.png",
    ]);
  });

  it("blocks SSRF targets (non-https, credentials, non-443, localhost, private IPv4/IPv6, redirect-to-private)", async () => {
    const provider = createStubProvider();
    const imageFetcher = vi.fn(async (url: string) => {
      if (url === "https://public.example.com/redirect-private") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/internal.png" },
        });
      }
      if (url === "https://public.example.com/redirect-http") {
        return new Response(null, {
          status: 301,
          headers: { location: "http://public.example.com/downgrade.png" },
        });
      }
      if (url.startsWith("https://public.example.com/loop")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://public.example.com/loop" },
        });
      }
      return new Response(VALID_PNG_BYTES, { status: 200 });
    });

    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
      imageFetcher,
    });

    const directBlockedUrls = [
      "http://example.com/image.png",
      "https://user:pass@example.com/image.png",
      "https://example.com:8443/image.png",
      "https://localhost/image.png",
      "https://sub.localhost/image.png",
      "https://printer.local/image.png",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://127.0.0.1/image.png",
      "https://10.0.0.1/image.png",
      "https://172.16.0.5/image.png",
      "https://192.168.1.10/image.png",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/image.png",
      "https://[::1]/image.png",
      "https://[fc00::1]/image.png",
      "https://[fe80::1]/image.png",
      "https://[::ffff:127.0.0.1]/image.png",
    ];

    for (const blockedUrl of directBlockedUrls) {
      const res = await app.fetch(
        makeRequest("/v1/inferences", {
          body: {
            model: "nsfw-filter-2",
            endpoint: "image-moderation",
            input: { image_url: blockedUrl },
          },
        }),
      );
      expect(res.status).toBe(200);
      const json = await readJson(res);
      expect(json.status).toBe("failed");
      expect(json.result).toBeNull();
      expect(json.error?.code).toBe("IMAGE_DOWNLOAD_FAILED");
    }

    // None of the direct SSRF attempts should have invoked imageFetcher
    expect(imageFetcher).not.toHaveBeenCalled();

    // Redirect-to-private, redirect-to-http, and redirect loop must also fail safely
    for (const redirectUrl of [
      "https://public.example.com/redirect-private",
      "https://public.example.com/redirect-http",
      "https://public.example.com/loop",
    ]) {
      const res = await app.fetch(
        makeRequest("/v1/inferences", {
          body: {
            model: "nsfw-filter-2",
            endpoint: "image-moderation",
            input: { image_url: redirectUrl },
          },
        }),
      );
      expect(res.status).toBe(200);
      const json = await readJson(res);
      expect(json.status).toBe("failed");
      expect(json.result).toBeNull();
      expect(json.error?.code).toBe("IMAGE_DOWNLOAD_FAILED");
    }
    expect(provider.moderateImage).not.toHaveBeenCalled();
  });

  it("rejects WebP, GIF, SVG, HTML, and spoofed data URLs with HTTP 200 status=failed INVALID_IMAGE_FORMAT", async () => {
    const provider = createStubProvider();
    const cases: Array<{ label: string; bytes: Uint8Array }> = [
      { label: "webp", bytes: WEBP_BYTES },
      { label: "gif", bytes: GIF_BYTES },
      { label: "svg", bytes: SVG_BYTES },
      { label: "html", bytes: HTML_BYTES },
    ];

    const imageFetcher: ImageFetcher = vi.fn(async (url) => {
      const match = cases.find((c) => url.endsWith(`/${c.label}`));
      return new Response(match ? match.bytes : HTML_BYTES, { status: 200 });
    });

    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
      imageFetcher,
    });

    for (const c of cases) {
      const res = await app.fetch(
        makeRequest("/v1/inferences", {
          body: {
            model: "nsfw-filter-2",
            endpoint: "image-moderation",
            input: { image_url: `https://cdn.example.com/${c.label}` },
          },
        }),
      );
      expect(res.status).toBe(200);
      const json = await readJson(res);
      expect(json.status).toBe("failed");
      expect(json.result).toBeNull();
      expect(json.error?.code).toBe("INVALID_IMAGE_FORMAT");
    }

    // Spoofed PNG data URL carrying WebP bytes + unsupported data:image/webp
    for (const badDataUrl of [
      `data:image/png;base64,${encodeBase64(WEBP_BYTES)}`,
      `data:image/webp;base64,${encodeBase64(WEBP_BYTES)}`,
      `data:image/svg+xml;base64,${encodeBase64(SVG_BYTES)}`,
      "data:image/png;base64,!!!not-valid-base64!!!",
    ]) {
      const res = await app.fetch(
        makeRequest("/v1/inferences", {
          body: {
            model: "nsfw-filter-2",
            endpoint: "image-moderation",
            input: { image_url: badDataUrl },
          },
        }),
      );
      expect(res.status).toBe(200);
      const json = await readJson(res);
      expect(json.status).toBe("failed");
      expect(json.result).toBeNull();
      expect(json.error?.code).toBe("INVALID_IMAGE_FORMAT");
    }

    expect(provider.moderateImage).not.toHaveBeenCalled();
  });

  it("enforces max image byte limit for both data URLs and streamed HTTPS responses", async () => {
    const provider = createStubProvider();
    const oversizedPayload = new Uint8Array(2048);
    oversizedPayload.set(VALID_PNG_BYTES, 0);

    const imageFetcher: ImageFetcher = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(oversizedPayload.subarray(0, 1024));
          controller.enqueue(oversizedPayload.subarray(1024));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    });

    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
      imageFetcher,
      maxImageBytes: 1024,
    });

    const dataRes = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "nsfw-filter-2",
          endpoint: "image-moderation",
          input: { image_url: `data:image/png;base64,${encodeBase64(oversizedPayload)}` },
        },
      }),
    );
    expect(dataRes.status).toBe(200);
    const dataJson = await readJson(dataRes);
    expect(dataJson.status).toBe("failed");
    expect(dataJson.error?.code).toBe("IMAGE_TOO_LARGE");

    const streamRes = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "nsfw-filter-2",
          endpoint: "image-moderation",
          input: { image_url: "https://cdn.example.com/huge.png" },
        },
      }),
    );
    expect(streamRes.status).toBe(200);
    const streamJson = await readJson(streamRes);
    expect(streamJson.status).toBe("failed");
    expect(streamJson.error?.code).toBe("IMAGE_TOO_LARGE");
    expect(provider.moderateImage).not.toHaveBeenCalled();
  });
});

describe("WorkersAiModerationProvider (Llama Guard 3 8B & Llama 3.2 11B Vision)", () => {
  it("handles Meta license auto-agreement and maps Llama Guard S-codes cleanly", async () => {
    const calls: Array<{ model: string; input: Record<string, unknown> }> = [];
    let agreedGuard = false;
    let agreedVision = false;

    const ai: WorkersAiRunner = {
      async run(model, input) {
        calls.push({ model, input });
        if (model === LLAMA_GUARD_MODEL) {
          if (input.prompt === "agree") {
            agreedGuard = true;
            return { response: "agreed" };
          }
          if (!agreedGuard) {
            throw new Error("5016: Thank you for using Meta Llama. Please submit the prompt 'agree'");
          }
          return { response: "unsafe\nS4, S12" };
        }
        if (model === LLAMA_VISION_MODEL) {
          if (input.prompt === "agree") {
            agreedVision = true;
            throw new Error(
              "5016: Thank you for agreeing to this model's terms. You may now use the model.",
            );
          }
          if (!agreedVision) {
            throw new Error("Meta Llama license agreement required");
          }
          return {
            response:
              '```json\n{"nudity": 0.92, "sexual_activity": 0.1, "sexual_suggestive": 0.7, "sexual_minors": 0.25}\n```',
          };
        }
        throw new Error(`Unexpected model: ${model}`);
      },
    };

    const provider = new WorkersAiModerationProvider(ai);

    const textData = await provider.moderateText({
      text: "Subtle policy violating prompt",
      threshold: 0.3,
      categories: ["sexual_explicit", "sexual_suggestive", "sexual_minors", "violence"],
    });
    expect(textData.flagged).toBe(true);
    expect(textData.categories.sexual_minors?.flagged).toBe(true);
    expect(textData.categories.sexual_explicit?.flagged).toBe(true);
    expect(textData.categories.sexual_suggestive?.flagged).toBe(true);
    expect(textData.categories.violence?.flagged).toBe(false);

    const imageData = await provider.moderateImage({
      image: {
        bytes: VALID_PNG_BYTES,
        mimeType: "image/png",
        base64: encodeBase64(VALID_PNG_BYTES),
        dataUrl: VALID_PNG_DATA_URL,
      },
      threshold: 0.5,
      strictSpecialCare: true,
    });
    expect(imageData).toEqual({
      flagged: true,
      categories: {
        nsfw: ["nudity", "sexual_suggestive"],
        special_care: ["sexual_minors"],
      },
    });

    expect(calls.some((c) => c.model === LLAMA_GUARD_MODEL && c.input.prompt === "agree")).toBe(
      true,
    );
    expect(calls.some((c) => c.model === LLAMA_VISION_MODEL && c.input.prompt === "agree")).toBe(
      true,
    );
  });

  it("supports structured Llama Guard object output and fails closed on unparseable outputs", async () => {
    const structuredAi: WorkersAiRunner = {
      async run(model) {
        if (model === LLAMA_GUARD_MODEL) {
          return { response: { safe: false, categories: ["S11"] } };
        }
        return { response: "I cannot parse this into JSON" };
      },
    };

    const provider = new WorkersAiModerationProvider(structuredAi);
    const textRes = await provider.moderateText({
      text: "subtle self harm message",
      threshold: 0.3,
      categories: ["self_harm", "sexual_explicit"],
    });
    expect(textRes.flagged).toBe(true);
    expect(textRes.categories.self_harm?.flagged).toBe(true);
    expect(textRes.categories.sexual_explicit?.flagged).toBe(false);

    await expect(
      provider.moderateImage({
        image: {
          bytes: VALID_PNG_BYTES,
          mimeType: "image/png",
          base64: encodeBase64(VALID_PNG_BYTES),
          dataUrl: VALID_PNG_DATA_URL,
        },
        threshold: 0.5,
        strictSpecialCare: true,
      }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);

    const app = createModGatewayApp({
      provider,
      authToken: TEST_TOKEN,
    });
    const failedImgRes = await app.fetch(
      makeRequest("/v1/inferences", {
        body: {
          model: "nsfw-filter-2",
          endpoint: "image-moderation",
          input: { image_url: VALID_PNG_DATA_URL },
        },
      }),
    );
    expect(failedImgRes.status).toBe(502);
    expect((await readJson(failedImgRes)).error.code).toBe("PROVIDER_UNAVAILABLE");
  });
});
