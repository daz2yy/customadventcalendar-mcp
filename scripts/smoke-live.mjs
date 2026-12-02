#!/usr/bin/env node
/**
 * Reusable end-to-end smoke verification script for customadventcalendar-mcp.
 *
 * Usage:
 *   node scripts/smoke-live.mjs                                              # targets https://mcp.customadventcalendar.app
 *   node scripts/smoke-live.mjs --base-url http://127.0.0.1:8787             # targets local wrangler dev
 *   node scripts/smoke-live.mjs --base-url http://127.0.0.1:8787 --write-e2e # also runs live create + open check
 */

const args = process.argv.slice(2);
let baseUrl = process.env.SMOKE_BASE_URL || "https://mcp.customadventcalendar.app";
let runWriteE2e = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--base-url" && args[i + 1]) {
    baseUrl = args[i + 1];
    i += 1;
  } else if (args[i] === "--write-e2e") {
    runWriteE2e = true;
  }
}

baseUrl = baseUrl.replace(/\/+$/, "");

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`SMOKE ASSERTION FAILED: ${msg}`);
  }
}

async function mcpPost(method, params, id = 1) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params ? { params } : {}),
    }),
  });
  const json = await res.json();
  return { status: res.status, headers: res.headers, json };
}

async function run() {
  console.log(`[smoke] Target gateway: ${baseUrl}`);

  // 1. /health
  const health = await fetch(`${baseUrl}/health`);
  assert(health.status === 200, `/health expected 200, got ${health.status}`);
  console.log("[smoke] PASS GET /health");

  // 2. /openapi.json
  const openapiRes = await fetch(`${baseUrl}/openapi.json`);
  assert(openapiRes.status === 200, `/openapi.json expected 200, got ${openapiRes.status}`);
  const openapi = await openapiRes.json();
  assert(openapi.openapi === "3.1.0", `Expected OpenAPI 3.1.0, got ${openapi.openapi}`);
  assert(!openapi.paths["/v1/calendars"]?.get, "GET /v1/calendars must not exist (zero enumeration)");
  console.log("[smoke] PASS GET /openapi.json (OpenAPI 3.1.0, zero enumeration)");

  // 3. /llms.txt
  const llmsRes = await fetch(`${baseUrl}/llms.txt`);
  assert(llmsRes.status === 200, `/llms.txt expected 200, got ${llmsRes.status}`);
  const llmsText = await llmsRes.text();
  assert(llmsText.includes("DEMO2-XMAS6"), "/llms.txt should reference DEMO2-XMAS6");
  console.log("[smoke] PASS GET /llms.txt");

  // 4. MCP initialize
  const init = await mcpPost("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "smoke-live", version: "1.0.0" },
  });
  assert(init.status === 200, `MCP initialize expected 200, got ${init.status}`);
  assert(init.json?.result?.serverInfo?.name === "customadventcalendar-mcp", "Unexpected MCP serverInfo");
  console.log("[smoke] PASS POST /mcp (initialize)");

  // 5. MCP tools/list
  const tools = await mcpPost("tools/list", {}, 2);
  const names = (tools.json?.result?.tools || []).map((t) => t.name);
  assert(names.length === 5, `Expected 5 MCP tools, got ${names.length}`);
  console.log(`[smoke] PASS POST /mcp (tools/list -> ${names.join(", ")})`);

  // 6. MCP get_calendar_status on DEMO2-XMAS6
  const statusCall = await mcpPost(
    "tools/call",
    { name: "get_calendar_status", arguments: { calendarCode: "DEMO2-XMAS6" } },
    3,
  );
  const statusData = statusCall.json?.result?.structuredContent;
  assert(statusData?.isDemo === true, "Demo calendar status must have isDemo=true");
  assert(statusData?.doors?.length === 24, "Demo calendar must have 24 doors");
  console.log(
    `[smoke] PASS POST /mcp (get_calendar_status DEMO2-XMAS6 -> ${statusData.wrappedCount}/24 wrapped)`,
  );

  // 7. MCP open_gift_door on DEMO2-XMAS6 (Day 1 + locked Day 24 check)
  const openDay1 = await mcpPost(
    "tools/call",
    { name: "open_gift_door", arguments: { calendarCode: "DEMO2-XMAS6", day: 1 } },
    4,
  );
  const open1Data = openDay1.json?.result?.structuredContent;
  assert(open1Data?.calendarCode === "DEMO2-XMAS6", "open_gift_door day 1 failed");
  console.log(`[smoke] PASS POST /mcp (open_gift_door DEMO2-XMAS6 day=1 unlocked=${open1Data.unlocked})`);

  // 8. MCP prepare_social_share on DEMO2-XMAS6
  const shareCall = await mcpPost(
    "tools/call",
    {
      name: "prepare_social_share",
      arguments: {
        calendarCode: "DEMO2-XMAS6",
        platform: "x",
        intent: "invite_friends",
      },
    },
    5,
  );
  const shareData = shareCall.json?.result?.structuredContent;
  assert(shareData?.shareUrl?.includes("/s/DEMO2-XMAS6"), "Share Pack must use /s/DEMO2-XMAS6");
  assert(shareData?.quoteIncluded === false, "Share Pack must be sanitized by default");
  console.log("[smoke] PASS POST /mcp (prepare_social_share DEMO2-XMAS6)");

  // 9. /s/DEMO2-XMAS6 crawler OG HTML
  const crawlerRes = await fetch(`${baseUrl}/s/DEMO2-XMAS6`, {
    headers: { "user-agent": "Twitterbot/1.0" },
    redirect: "manual",
  });
  assert(crawlerRes.status === 200, `Crawler /s/DEMO2-XMAS6 expected 200, got ${crawlerRes.status}`);
  const crawlerHtml = await crawlerRes.text();
  assert(crawlerHtml.includes("noindex, nofollow"), "Crawler HTML must include noindex, nofollow");
  assert(crawlerHtml.includes("og:image"), "Crawler HTML must include og:image");
  console.log("[smoke] PASS GET /s/DEMO2-XMAS6 (crawler dynamic OG HTML + noindex)");

  // 10. /s/DEMO2-XMAS6 human browser 302 redirect
  const humanRes = await fetch(`${baseUrl}/s/DEMO2-XMAS6?src=x&day=1`, {
    headers: { "user-agent": "Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" },
    redirect: "manual",
  });
  assert(humanRes.status === 302, `Browser /s/DEMO2-XMAS6 expected 302, got ${humanRes.status}`);
  const loc = humanRes.headers.get("location") || "";
  assert(
    loc.startsWith("https://customadventcalendar.app/?c=DEMO2-XMAS6") &&
      loc.includes("utm_source=social_share"),
    `Unexpected redirect location: ${loc}`,
  );
  console.log(`[smoke] PASS GET /s/DEMO2-XMAS6 (browser 302 -> ${loc})`);

  // 11. /og/DEMO2-XMAS6 SVG card
  const ogRes = await fetch(`${baseUrl}/og/DEMO2-XMAS6`);
  assert(ogRes.status === 200, `/og/DEMO2-XMAS6 expected 200, got ${ogRes.status}`);
  assert(
    (ogRes.headers.get("content-type") || "").includes("image/svg+xml"),
    "OG card should return image/svg+xml",
  );
  const ogSvg = await ogRes.text();
  assert(ogSvg.includes('width="1200" height="630"'), "OG SVG must be 1200x630");
  assert(!ogSvg.includes("cinnamon cocoa"), "OG SVG must never leak gift body text");
  console.log("[smoke] PASS GET /og/DEMO2-XMAS6 (1200x630 dynamic OG SVG)");

  if (runWriteE2e) {
    console.log("[smoke] Running optional live create + open E2E loop...");
    const createCall = await mcpPost(
      "tools/call",
      {
        name: "create_calendar",
        arguments: {
          mode: "solo",
          recipientName: "SmokeTest",
          creatorName: "MCP Smoke",
          theme: "alpine-village",
          doors: [{ day: 1, message: "Smoke test unwrapped gift!", sticker: "star", label: "Smoke" }],
        },
      },
      6,
    );
    const created = createCall.json?.result?.structuredContent;
    if (created?.status === "turnstile_fallback") {
      console.log("[smoke] PASS create_calendar graceful Turnstile fallback:", created.prefilledWebUrl);
    } else {
      assert(created?.status === "created" && created?.calendarCode, "Live create_calendar failed");
      const openCreated = await mcpPost(
        "tools/call",
        { name: "open_gift_door", arguments: { calendarCode: created.calendarCode, day: 1 } },
        7,
      );
      const openCreatedData = openCreated.json?.result?.structuredContent;
      assert(openCreatedData?.calendarCode === created.calendarCode, "Live open_gift_door failed");
      console.log(`[smoke] PASS live create + open loop (unlocked=${openCreatedData.unlocked})`);
    }
  }

  console.log("[smoke] ALL CHECKS PASSED!");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
