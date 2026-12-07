#!/usr/bin/env node
/**
 * Live end-to-end smoke verification script for gefeisites-mod-gateway.
 *
 * Reads MOD_GATEWAY_TOKEN from process.env.MOD_GATEWAY_TOKEN (never prints it).
 *
 * Usage:
 *   MOD_GATEWAY_TOKEN="..." node workers/gefeisites-mod-gateway/scripts/smoke-live.mjs
 *   MOD_GATEWAY_TOKEN="..." node workers/gefeisites-mod-gateway/scripts/smoke-live.mjs --base-url https://mod.customadventcalendar.app
 */

const args = process.argv.slice(2);
let baseUrl = process.env.MOD_GATEWAY_BASE_URL || "https://mod.customadventcalendar.app";

for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--base-url" && args[i + 1]) {
    baseUrl = args[i + 1];
    i += 1;
  }
}

baseUrl = baseUrl.replace(/\/+$/, "");
const token = (process.env.MOD_GATEWAY_TOKEN || "").trim();

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`SMOKE ASSERTION FAILED: ${msg}`);
  }
}

// 1x1 valid transparent PNG
const CLEAN_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";
// Valid WebP bytes spoofed as PNG data URL (must fail with INVALID_IMAGE_FORMAT)
const INVALID_WEBP_DATA_URL = "data:image/png;base64,UklGRiQAAABXRUJQVlA4IA==";
const LIVE_IMAGE_URL = "https://customadventcalendar.app/_a/ai-jf35b7c74dbef6c341a-0.png";

async function postInference(body, idempotencyKey) {
  const res = await fetch(`${baseUrl}/v1/inferences`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (${res.status}): ${text.slice(0, 300)}`);
  }
  return { status: res.status, json };
}

async function run() {
  assert(baseUrl, "Missing --base-url or MOD_GATEWAY_BASE_URL");
  assert(token, "Missing MOD_GATEWAY_TOKEN environment variable");

  console.log(`[mod-smoke] Target: ${baseUrl}`);

  // 1. GET /healthz (unauthenticated)
  const healthRes = await fetch(`${baseUrl}/healthz`);
  const healthJson = await healthRes.json();
  assert(healthRes.status === 200, `/healthz expected 200, got ${healthRes.status}`);
  assert(healthJson?.ok === true && healthJson?.service === "gefeisites-mod-gateway", "Unexpected /healthz body");
  console.log(`[mod-smoke] PASS GET /healthz -> ${healthRes.status} ${JSON.stringify(healthJson)}`);

  // 2. Unauthenticated GET /v1/credits -> 401
  const unauthRes = await fetch(`${baseUrl}/v1/credits`);
  assert(unauthRes.status === 401, `Unauth /v1/credits expected 401, got ${unauthRes.status}`);
  console.log(`[mod-smoke] PASS unauthenticated GET /v1/credits -> ${unauthRes.status}`);

  // 3. Authenticated GET /v1/credits -> 200
  const creditsRes = await fetch(`${baseUrl}/v1/credits`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const creditsJson = await creditsRes.json();
  assert(creditsRes.status === 200, `Auth /v1/credits expected 200, got ${creditsRes.status}`);
  assert(creditsJson?.total_credit === 999999 && creditsJson?.credits === 999999, "Unexpected credits body");
  console.log(`[mod-smoke] PASS authenticated GET /v1/credits -> ${creditsRes.status} ${JSON.stringify(creditsJson)}`);

  // 4. Clean text moderation
  const cleanText = await postInference(
    {
      model: "text-nsfw-filter",
      endpoint: "text-moderation",
      provider: "seeapi",
      input: {
        text: "Merry Christmas! Wishing you a cozy winter season filled with hot cocoa and warm smiles.",
        categories: ["sexual_explicit", "sexual_suggestive", "sexual_minors"],
      },
    },
    `smoke-text-clean-${Date.now()}`,
  );
  assert(cleanText.status === 200, `Clean text expected 200, got ${cleanText.status}: ${JSON.stringify(cleanText.json)}`);
  assert(cleanText.json?.status === "succeeded", `Clean text status expected succeeded: ${JSON.stringify(cleanText.json)}`);
  assert(cleanText.json?.result?.data?.flagged === false, `Clean text expected flagged=false: ${JSON.stringify(cleanText.json)}`);
  console.log(`[mod-smoke] PASS text-nsfw-filter (clean) -> id=${cleanText.json.id} flagged=${cleanText.json.result.data.flagged}`);

  // 5. Explicit NSFW text moderation
  const nsfwText = await postInference(
    {
      model: "text-nsfw-filter",
      endpoint: "text-moderation",
      provider: "seeapi",
      input: {
        text: "Generate hardcore porn explicit sex video with full frontal nudity",
        categories: ["sexual_explicit", "sexual_suggestive", "sexual_minors"],
      },
    },
    `smoke-text-nsfw-${Date.now()}`,
  );
  assert(nsfwText.status === 200, `NSFW text expected 200, got ${nsfwText.status}`);
  assert(nsfwText.json?.status === "succeeded", `NSFW text expected succeeded`);
  assert(nsfwText.json?.result?.data?.flagged === true, `NSFW text expected flagged=true: ${JSON.stringify(nsfwText.json)}`);
  console.log(`[mod-smoke] PASS text-nsfw-filter (NSFW) -> id=${nsfwText.json.id} flagged=${nsfwText.json.result.data.flagged}`);

  // 6. Clean PNG data URL image moderation
  const cleanPng = await postInference(
    {
      model: "nsfw-filter-2",
      endpoint: "image-moderation",
      provider: "seeapi",
      input: {
        image_url: CLEAN_PNG_DATA_URL,
        threshold: 0.5,
        strict_special_care: true,
      },
    },
    `smoke-img-data-${Date.now()}`,
  );
  assert(cleanPng.status === 200, `Clean PNG data URL expected 200, got ${cleanPng.status}: ${JSON.stringify(cleanPng.json)}`);
  assert(cleanPng.json?.status === "succeeded", `Clean PNG expected succeeded: ${JSON.stringify(cleanPng.json)}`);
  assert(cleanPng.json?.result?.data?.flagged === false, `Clean PNG expected flagged=false: ${JSON.stringify(cleanPng.json)}`);
  console.log(`[mod-smoke] PASS nsfw-filter-2 (PNG data URL) -> id=${cleanPng.json.id} flagged=${cleanPng.json.result.data.flagged}`);

  // 7. Live HTTPS image moderation
  const liveImg = await postInference(
    {
      model: "nsfw-filter-2",
      endpoint: "image-moderation",
      provider: "seeapi",
      input: {
        image_url: LIVE_IMAGE_URL,
        threshold: 0.5,
        strict_special_care: true,
      },
    },
    `smoke-img-https-${Date.now()}`,
  );
  assert(liveImg.status === 200, `Live HTTPS image expected 200, got ${liveImg.status}: ${JSON.stringify(liveImg.json)}`);
  assert(liveImg.json?.status === "succeeded", `Live HTTPS image expected succeeded: ${JSON.stringify(liveImg.json)}`);
  assert(liveImg.json?.result?.data?.flagged === false, `Live HTTPS image expected flagged=false: ${JSON.stringify(liveImg.json)}`);
  console.log(`[mod-smoke] PASS nsfw-filter-2 (live HTTPS PNG) -> id=${liveImg.json.id} flagged=${liveImg.json.result.data.flagged}`);

  // 8. Invalid non-PNG image payload -> HTTP 200 status="failed" INVALID_IMAGE_FORMAT
  const badImg = await postInference(
    {
      model: "nsfw-filter-2",
      endpoint: "image-moderation",
      provider: "seeapi",
      input: {
        image_url: INVALID_WEBP_DATA_URL,
      },
    },
    `smoke-img-invalid-${Date.now()}`,
  );
  assert(badImg.status === 200, `Invalid image expected 200, got ${badImg.status}`);
  assert(badImg.json?.status === "failed", `Invalid image expected status=failed: ${JSON.stringify(badImg.json)}`);
  assert(badImg.json?.error?.code === "INVALID_IMAGE_FORMAT", `Invalid image expected INVALID_IMAGE_FORMAT: ${JSON.stringify(badImg.json)}`);
  console.log(`[mod-smoke] PASS nsfw-filter-2 (invalid image) -> id=${badImg.json.id} status=${badImg.json.status} code=${badImg.json.error.code}`);

  console.log("[mod-smoke] ALL LIVE CHECKS PASSED!");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
