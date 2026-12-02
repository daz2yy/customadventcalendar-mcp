import { describe, expect, it } from "vitest";
import { FixedClock } from "../src/adapters/clock.js";
import { GeFeiSitesHttpAdapter, idToScore } from "../src/adapters/gefeiSitesStore.js";
import { InMemoryRateLimiterAdapter } from "../src/adapters/rateLimiter.js";
import { createApp } from "../src/app.js";
import { DEMO_CALENDAR_CODE } from "../src/types.js";
import { createTestHarness } from "./helpers.js";

describe("Ticket 01: MCP Streamable HTTP, status lookup, Demo Calendar & zero enumeration", () => {
  it("handles MCP initialize, notifications/initialized, ping, and tools/list with exact 5 tools", async () => {
    const { app, mcpCall } = createTestHarness();

    const init = await mcpCall("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    expect(init.status).toBe(200);
    expect(init.headers.get("access-control-allow-origin")).toBe("*");
    expect(init.headers.get("mcp-session-id")).toBeTruthy();
    expect(init.body.result.protocolVersion).toBe("2025-03-26");
    expect(init.body.result.serverInfo.name).toBe("customadventcalendar-mcp");

    // Notification returns 202 with empty body
    const notifRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
    );
    expect(notifRes.status).toBe(202);

    const ping = await mcpCall("ping");
    expect(ping.status).toBe(200);
    expect(ping.body.result).toEqual({});

    const list = await mcpCall("tools/list");
    expect(list.status).toBe(200);
    const toolNames = list.body.result.tools.map((t: { name: string }) => t.name);
    expect(toolNames).toEqual([
      "get_calendar_status",
      "open_gift_door",
      "create_calendar",
      "seal_gift_door",
      "prepare_social_share",
    ]);
  });

  it("serves OpenAPI 3.1 spec, /llms.txt, and CORS preflight", async () => {
    const { app } = createTestHarness();

    const openapiRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/openapi.json"),
    );
    expect(openapiRes.status).toBe(200);
    expect(openapiRes.headers.get("access-control-allow-origin")).toBe("*");
    const spec = (await openapiRes.json()) as Record<string, any>;
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/v1/calendars/{code}"]?.get?.operationId).toBe("get_calendar_status");
    expect(spec.paths["/v1/calendars"]?.get).toBeUndefined(); // Zero enumeration!

    const llmsRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/llms.txt"),
    );
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get("access-control-allow-origin")).toBe("*");
    const llmsText = await llmsRes.text();
    expect(llmsText).toContain("https://mcp.customadventcalendar.app/mcp");
    expect(llmsText).toContain(DEMO_CALENDAR_CODE);

    const preflight = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/mcp", { method: "OPTIONS" }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("returns full non-spoiler status for Demo Calendar via MCP and REST without leaking door bodies", async () => {
    const { app, callTool } = createTestHarness({ nowIso: "2026-12-02T12:00:00Z" });

    const mcpRes = await callTool("get_calendar_status", {
      calendarCode: `https://customadventcalendar.app/?c=${DEMO_CALENDAR_CODE}`,
    });
    expect(mcpRes.isError).toBe(false);
    expect(mcpRes.data.calendarCode).toBe(DEMO_CALENDAR_CODE);
    expect(mcpRes.data.isDemo).toBe(true);
    expect(mcpRes.data.isGolden).toBe(true);
    expect(mcpRes.data.totalDoors).toBe(24);
    expect(mcpRes.data.doors).toHaveLength(24);
    expect(mcpRes.data.unlockedCount).toBe(2);
    expect(mcpRes.data.doors[0].status).toBe("sealed_unlocked");
    expect(mcpRes.data.doors[1].senders).toEqual(["Secret Snowman"]);
    expect(mcpRes.data.doors[2].status).toBe("sealed_locked");
    expect(mcpRes.data.webUrl).toContain("utm_source=mcp");

    // Never leak sealed body text in status response
    const serialized = JSON.stringify(mcpRes.data);
    expect(serialized).not.toContain("gingerbread latte");
    expect(serialized).not.toContain("holiday movie marathon");

    // REST parity check
    const restRes = await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/v1/calendars/${DEMO_CALENDAR_CODE}`),
    );
    expect(restRes.status).toBe(200);
    const restBody = (await restRes.json()) as Record<string, any>;
    expect(restBody.calendarCode).toBe(DEMO_CALENDAR_CODE);
    expect(restBody.isDemo).toBe(true);
    expect(restBody.doors).toHaveLength(24);
  });

  it("extracts exact 10-char Calendar Code from links and enforces zero enumeration / invalid code rejection", async () => {
    const { app, store, callTool } = createTestHarness({ nowIso: "2026-12-02T12:00:00Z" });

    store.seedCalendar(
      {
        calendarCode: "abc1234567",
        isDemo: false,
        mode: "friends",
        recipientName: "Alex",
        theme: "nordic-forest",
        locale: "en",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [
            {
              day: 1,
              bodyId: "body000001",
              sender: "Sam",
              anonymous: false,
              sticker: "pine",
              label: "Pine Note",
            },
          ],
        },
      },
      { body000001: "TOP_SECRET_MESSAGE_DO_NOT_LEAK" },
    );

    const byShortlink = await callTool("get_calendar_status", {
      calendarCode: "https://mcp.customadventcalendar.app/s/abc1234567?src=x",
    });
    expect(byShortlink.isError).toBe(false);
    expect(byShortlink.data.calendarCode).toBe("abc1234567");
    expect(byShortlink.data.recipientName).toBe("Alex");
    expect(JSON.stringify(byShortlink.data)).not.toContain("TOP_SECRET_MESSAGE_DO_NOT_LEAK");

    // Malformed code rejected
    const badCode = await callTool("get_calendar_status", { calendarCode: "short*" });
    expect(badCode.isError).toBe(true);
    expect(badCode.data.error).toBe("INVALID_CALENDAR_CODE");

    // Nonexistent 10-char code returns clean 404
    const missingRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/zzzzzzzzzz"),
    );
    expect(missingRes.status).toBe(404);

    // Zero enumeration: GET /v1/calendars is blocked (405)
    const listAttempt = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars"),
    );
    expect(listAttempt.status).toBe(405);
  });

  it("reads Friends Fill, Make For Someone, and Golden Upgrade via GeFeiSitesHttpAdapter wire format", async () => {
    const tagId = "00000tag01";
    const goldId = "0000gold01";
    const mapId = "00000map01";

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const p = url.pathname;
      const scope = url.searchParams.get("scope");

      if (p === "/_p/calendar/rec/frnd000001") {
        return new Response(
          JSON.stringify({
            id: "frnd000001",
            created_at: Date.UTC(2026, 10, 20),
            data: { host: "Mina", theme: "royal-starlight", mode: "friends", season_year: 2026 },
          }),
          { status: 200 },
        );
      }
      if (p === "/_p/calendar/board" && scope === "k:frnd000001-gold") {
        return new Response(JSON.stringify({ entries: [{ score: idToScore(goldId) }] }), { status: 200 });
      }
      if (p === `/_p/cal-gold/rec/${goldId}`) {
        return new Response(
          JSON.stringify({ id: goldId, data: { cid: "frnd000001", from: "Team" } }),
          { status: 200 },
        );
      }
      if (p === "/_p/calendar/board" && scope === "rec:frnd000001") {
        return new Response(JSON.stringify({ entries: [{ score: idToScore(tagId) }] }), { status: 200 });
      }
      if (p === `/_p/door-tag/rec/${tagId}`) {
        return new Response(
          JSON.stringify({
            id: tagId,
            data: {
              cid: "frnd000001",
              day: 4,
              sender: "Kai",
              anon: false,
              sticker: "star",
              body_id: "0000body04",
              prompt_tag: "Star Hint",
            },
          }),
          { status: 200 },
        );
      }
      if (p === "/_p/calendar/rec/solo000001") {
        return new Response(
          JSON.stringify({
            id: "solo000001",
            created_at: Date.UTC(2026, 10, 22),
            data: { host: "Ben", maker: "Eva", theme: "alpine-village", mode: "solo" },
          }),
          { status: 200 },
        );
      }
      if (p === "/_p/cal-map/board" && scope === "k:solo000001-m0") {
        return new Response(JSON.stringify({ entries: [{ score: idToScore(mapId) }] }), { status: 200 });
      }
      if (p === `/_p/cal-map/rec/${mapId}`) {
        return new Response(
          JSON.stringify({
            id: mapId,
            created_at: 1764000000000,
            data: {
              doors_json: JSON.stringify({
                v: 1764000000000,
                d: { "1": ["0000sbody1", "cocoa", "Warm Cup"] },
              }),
            },
          }),
          { status: 200 },
        );
      }
      if (p.endsWith("/board")) {
        return new Response(JSON.stringify({ entries: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    };

    const clock = new FixedClock("2026-12-02T12:00:00Z");
    const app = createApp({
      store: new GeFeiSitesHttpAdapter({
        upstreamOrigin: "https://customadventcalendar.app",
        fetchImpl: mockFetch,
      }),
      clock,
      rateLimiter: new InMemoryRateLimiterAdapter(clock),
    });

    const friendsRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/frnd000001"),
    );
    expect(friendsRes.status).toBe(200);
    const friendsData = (await friendsRes.json()) as Record<string, any>;
    expect(friendsData.recipientName).toBe("Mina");
    expect(friendsData.isGolden).toBe(true);
    expect(friendsData.goldenFrom).toBe("Team");
    expect(friendsData.wrappedCount).toBe(1);
    expect(friendsData.doors[3].stickers).toEqual(["star"]);
    expect(friendsData.doors[3].labels).toEqual(["Star Hint"]);

    const soloRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/solo000001"),
    );
    expect(soloRes.status).toBe(200);
    const soloData = (await soloRes.json()) as Record<string, any>;
    expect(soloData.mode).toBe("solo");
    expect(soloData.creatorName).toBe("Eva");
    expect(soloData.wrappedCount).toBe(1);
    expect(soloData.doors[0].stickers).toEqual(["cocoa"]);
    expect(soloData.doors[0].labels).toEqual(["Warm Cup"]);
  });
});
