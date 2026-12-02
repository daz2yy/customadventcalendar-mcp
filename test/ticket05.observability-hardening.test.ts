import { describe, expect, it } from "vitest";
import { FixedClock } from "../src/adapters/clock.js";
import { KvNamespaceLike, KvRateLimiterAdapter } from "../src/adapters/rateLimiter.js";
import { createTestHarness } from "./helpers.js";

describe("Ticket 05: Zero-PII telemetry, security headers & production KV rate limiter", () => {
  it("emits strictly zero-PII aggregate telemetry (never logs Calendar Codes, names, messages, or IPs)", async () => {
    const { app, callTool, telemetry } = createTestHarness({
      nowIso: "2026-12-02T12:00:00Z",
    });

    const created = await callTool(
      "create_calendar",
      {
        mode: "friends",
        recipientName: "SuperPrivateNameXYZ",
      },
      { ip: "203.0.113.222" },
    );
    const code = created.data.calendarCode as string;

    await callTool(
      "seal_gift_door",
      {
        calendarCode: code,
        day: 1,
        message: "UltraSecretBirthdayGiftText999",
        senderName: "PrivateSenderABC",
      },
      { ip: "203.0.113.222" },
    );

    await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/v1/calendars/${code}`, {
        headers: { "cf-connecting-ip": "203.0.113.222" },
      }),
    );

    await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/s/${code}`, {
        headers: { "user-agent": "Twitterbot/1.0" },
      }),
    );

    await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/og/${code}`),
    );

    expect(telemetry.events.length).toBe(5);
    expect(telemetry.events[0]?.route).toBe("/mcp");
    expect(telemetry.events[0]?.mcpTool).toBe("create_calendar");
    expect(telemetry.events[0]?.statusBucket).toBe("2xx");
    expect(telemetry.events[0]?.rateLimitBucket).toBe("ok");

    expect(telemetry.events[2]?.route).toBe("/v1/calendars/:code");
    expect(telemetry.events[3]?.route).toBe("/s/:code");
    expect(telemetry.events[4]?.route).toBe("/og/:code");

    // Verify ZERO PII anywhere in emitted telemetry
    const serializedTelemetry = JSON.stringify(telemetry.events);
    expect(serializedTelemetry).not.toContain(code);
    expect(serializedTelemetry).not.toContain("SuperPrivateNameXYZ");
    expect(serializedTelemetry).not.toContain("UltraSecretBirthdayGiftText999");
    expect(serializedTelemetry).not.toContain("PrivateSenderABC");
    expect(serializedTelemetry).not.toContain("203.0.113.222");
  });

  it("sets standard security, CORS, and MCP compatibility headers across routes", async () => {
    const { app, mcpCall } = createTestHarness();

    const mcp = await mcpCall("initialize", { protocolVersion: "2025-06-18" });
    expect(mcp.headers.get("mcp-protocol-version")).toBe("2025-06-18");
    expect(mcp.headers.get("x-content-type-options")).toBe("nosniff");
    expect(mcp.headers.get("referrer-policy")).toBe("no-referrer");
    expect(mcp.headers.get("x-frame-options")).toBe("DENY");
    expect(mcp.headers.get("access-control-allow-origin")).toBe("*");

    const health = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/health"),
    );
    expect(health.status).toBe(200);
    expect(health.headers.get("x-content-type-options")).toBe("nosniff");
    expect(health.headers.get("access-control-allow-origin")).toBe("*");

    const root = await app.fetch(new Request("https://mcp.customadventcalendar.app/"));
    expect(root.status).toBe(200);
    const rootJson = (await root.json()) as Record<string, any>;
    expect(rootJson.endpoints.mcp).toBe("https://mcp.customadventcalendar.app/mcp");
  });

  it("enforces fixed-window limits in KvRateLimiterAdapter and resets after window expiration", async () => {
    const kvMap = new Map<string, string>();
    const fakeKv: KvNamespaceLike = {
      async get(k) {
        return kvMap.get(k) ?? null;
      },
      async put(k, v) {
        kvMap.set(k, v);
      },
    };

    const clock = new FixedClock("2026-12-02T12:00:00Z");
    const limiter = new KvRateLimiterAdapter(fakeKv, clock);

    const r1 = await limiter.consume("create:abc", 2, 3600);
    const r2 = await limiter.consume("create:abc", 2, 3600);
    const r3 = await limiter.consume("create:abc", 2, 3600);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThan(0);

    // Advance past 1 hour window -> allowed again
    clock.advanceMs(3601 * 1000);
    const r4 = await limiter.consume("create:abc", 2, 3600);
    expect(r4.allowed).toBe(true);
  });
});
