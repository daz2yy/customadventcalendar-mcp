import { describe, expect, it } from "vitest";
import { FixedClock } from "../src/adapters/clock.js";
import { GeFeiSitesHttpAdapter } from "../src/adapters/gefeiSitesStore.js";
import { InMemoryRateLimiterAdapter } from "../src/adapters/rateLimiter.js";
import { createApp } from "../src/app.js";
import { DEMO_CALENDAR_CODE } from "../src/types.js";
import { createTestHarness } from "./helpers.js";

describe("Ticket 03: Write loop, 24-door solo batch, Owner Key, moderation, rate limits & Turnstile fallback", () => {
  it("creates a Friends Fill Calendar, returns one-time Owner Key claim link, and seals doors (explicit + auto-pick + anonymous)", async () => {
    const { callTool } = createTestHarness({ nowIso: "2026-12-05T12:00:00Z" });

    const created = await callTool("create_calendar", {
      mode: "friends",
      recipientName: "Elena",
      theme: "nordic-forest",
    });
    expect(created.isError).toBe(false);
    expect(created.data.status).toBe("created");
    expect(created.data.calendarCode).toMatch(/^[a-z0-9]{10}$/);
    expect(created.data.shareUrl).toBe(
      `https://mcp.customadventcalendar.app/s/${created.data.calendarCode}`,
    );
    expect(created.data.ownerClaimUrl).toContain(
      `https://customadventcalendar.app/?c=${created.data.calendarCode}#owner=`,
    );
    expect(created.data.ownerKeyWarning).toContain("Owner Key");

    // Seal Day 1 explicitly with profanity masking
    const seal1 = await callTool(
      "seal_gift_door",
      {
        calendarCode: created.data.calendarCode,
        day: 1,
        message: "Holy shit you are the best friend ever!",
        senderName: "Lucas",
        sticker: "cocoa",
        label: "Warm Mug",
      },
      { ip: "198.51.100.1" },
    );
    expect(seal1.isError).toBe(false);
    expect(seal1.data.day).toBe(1);
    expect(seal1.data.autoSelectedDay).toBe(false);

    // Seal without specifying day -> auto-picks Day 2 as anonymous Secret Snowman
    const seal2 = await callTool(
      "seal_gift_door",
      {
        calendarCode: created.data.calendarCode,
        message: "Surprise cozy playlist for Day 2!",
        anonymous: true,
        sticker: "lantern",
      },
      { ip: "198.51.100.1" },
    );
    expect(seal2.isError).toBe(false);
    expect(seal2.data.day).toBe(2);
    expect(seal2.data.autoSelectedDay).toBe(true);
    expect(seal2.data.sender).toBe("Secret Snowman");

    // Unwrap Day 1 & Day 2 to verify masked profanity and anonymous sender persisted
    const open1 = await callTool("open_gift_door", {
      calendarCode: created.data.calendarCode,
      day: 1,
    });
    expect(open1.data.doors[0].gifts[0].message).toBe("Holy s*** you are the best friend ever!");

    const open2 = await callTool("open_gift_door", {
      calendarCode: created.data.calendarCode,
      day: 2,
    });
    expect(open2.data.doors[0].gifts[0].sender).toBe("Secret Snowman");
    expect(open2.data.doors[0].gifts[0].message).toBe("Surprise cozy playlist for Day 2!");
  });

  it("creates a Make For Someone (solo) Calendar with all 24 Gift Doors batch-sealed in one call and rejects Contributor sealing", async () => {
    const { callTool } = createTestHarness({ nowIso: "2026-12-25T12:00:00Z" });

    const doors = Array.from({ length: 24 }, (_, idx) => ({
      day: idx + 1,
      message: `Cozy surprise note for December ${idx + 1}!`,
      sticker: idx % 2 === 0 ? "gift" : "star",
      label: `Day ${idx + 1}`,
    }));

    const created = await callTool("create_calendar", {
      mode: "solo",
      recipientName: "Mateo",
      creatorName: "Sofia",
      theme: "royal-starlight",
      doors,
    });
    expect(created.isError).toBe(false);
    expect(created.data.sealedDoorsCount).toBe(24);
    expect(created.data.ownerClaimUrl).toContain("#owner=");

    const opened = await callTool("open_gift_door", {
      calendarCode: created.data.calendarCode,
      day: "all_unlocked",
    });
    expect(opened.data.doors).toHaveLength(24);
    expect(opened.data.doors[23].gifts[0].message).toBe("Cozy surprise note for December 24!");
    expect(opened.data.doors[23].gifts[0].sender).toBe("Sofia");

    // Contributor cannot seal doors on a solo Calendar
    const sealSolo = await callTool("seal_gift_door", {
      calendarCode: created.data.calendarCode,
      day: 1,
      message: "Trying to write to solo",
      senderName: "Outsider",
    });
    expect(sealSolo.isError).toBe(true);
    expect(sealSolo.data.error).toBe("MODE_NOT_WRITABLE");
  });

  it("rejects writes to read-only Demo Calendar and enforces all content moderation rules", async () => {
    const { app, callTool } = createTestHarness();

    const demoWrite = await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/v1/calendars/${DEMO_CALENDAR_CODE}/doors`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          day: 1,
          message: "Trying to overwrite demo",
          senderName: "Tester",
        }),
      }),
    );
    expect(demoWrite.status).toBe(403);
    const demoErr = (await demoWrite.json()) as Record<string, any>;
    expect(demoErr.error).toBe("DEMO_READ_ONLY");

    const cal = await callTool("create_calendar", {
      mode: "friends",
      recipientName: "TestRecip",
    });

    // URL blocked
    const urlMsg = await callTool("seal_gift_door", {
      calendarCode: cal.data.calendarCode,
      message: "Check out https://evil.example.com for gifts!",
      senderName: "Spammer",
    });
    expect(urlMsg.isError).toBe(true);
    expect(urlMsg.data.error).toBe("CONTENT_MODERATION_FAILED");

    // >200 chars blocked
    const longMsg = await callTool("seal_gift_door", {
      calendarCode: cal.data.calendarCode,
      message: "a".repeat(201),
      senderName: "Verbose",
    });
    expect(longMsg.isError).toBe(true);
    expect(longMsg.data.error).toBe("CONTENT_MODERATION_FAILED");

    // >18 char label blocked
    const longLabel = await callTool("seal_gift_door", {
      calendarCode: cal.data.calendarCode,
      message: "Nice short note",
      senderName: "Friend",
      label: "1234567890123456789",
    });
    expect(longLabel.isError).toBe(true);
    expect(longLabel.data.error).toBe("CONTENT_MODERATION_FAILED");

    // Invalid sticker & invalid theme rejected
    const badSticker = await callTool("seal_gift_door", {
      calendarCode: cal.data.calendarCode,
      message: "Nice short note",
      senderName: "Friend",
      sticker: "invalid-sticker",
    });
    expect(badSticker.isError).toBe(true);
    expect(badSticker.data.error).toBe("INVALID_INPUT");

    const badTheme = await callTool("create_calendar", {
      mode: "friends",
      recipientName: "Someone",
      theme: "neon-cyberpunk",
    });
    expect(badTheme.isError).toBe(true);
    expect(badTheme.data.error).toBe("INVALID_INPUT");
  });

  it("enforces per-IP 5 Calendars/hour and per-Calendar 3 Gift Doors rate limits (HTTP 429 & MCP structured error)", async () => {
    const { app, callTool } = createTestHarness();
    const creatorIp = "198.51.100.77";

    let lastCode = "";
    for (let i = 1; i <= 5; i++) {
      const res = await app.fetch(
        new Request("https://mcp.customadventcalendar.app/v1/calendars", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": creatorIp,
          },
          body: JSON.stringify({ mode: "friends", recipientName: `User ${i}` }),
        }),
      );
      expect(res.status).toBe(201);
      const data = (await res.json()) as Record<string, any>;
      lastCode = data.calendarCode;
    }

    // 6th Calendar in the same hour is rate limited (HTTP 429)
    const sixth = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": creatorIp,
        },
        body: JSON.stringify({ mode: "friends", recipientName: "User 6" }),
      }),
    );
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get("retry-after")).toBeTruthy();

    // Contributor sealing: 3 doors allowed per IP per Calendar, 4th rejected
    const contributorIp = "198.51.100.88";
    for (let d = 1; d <= 3; d++) {
      const s = await callTool(
        "seal_gift_door",
        {
          calendarCode: lastCode,
          day: d,
          message: `Door ${d} note`,
          senderName: "Friend",
        },
        { ip: contributorIp },
      );
      expect(s.isError).toBe(false);
    }

    const fourthDoor = await callTool(
      "seal_gift_door",
      {
        calendarCode: lastCode,
        day: 4,
        message: "Door 4 should be rate limited",
        senderName: "Friend",
      },
      { ip: contributorIp },
    );
    expect(fourthDoor.isError).toBe(true);
    expect(fourthDoor.data.error).toBe("RATE_LIMITED");
  });

  it("degrades gracefully with prefilled web fallback URL when upstream Turnstile blocks writes", async () => {
    const { store, callTool } = createTestHarness();
    const created = await callTool("create_calendar", {
      mode: "friends",
      recipientName: "Maya",
    });

    store.simulateTurnstileOnWrite = true;

    const createFallback = await callTool("create_calendar", {
      mode: "friends",
      recipientName: "Oliver",
      theme: "alpine-village",
    });
    expect(createFallback.isError).toBe(false);
    expect(createFallback.data.status).toBe("turnstile_fallback");
    expect(createFallback.data.fallbackRequired).toBe(true);
    expect(createFallback.data.prefilledWebUrl).toContain("https://customadventcalendar.app/");
    expect(createFallback.data.prefilledWebUrl).toContain("host=Oliver");
    expect(createFallback.data.prefilledWebUrl).toContain("utm_medium=turnstile_fallback");

    const sealFallback = await callTool("seal_gift_door", {
      calendarCode: created.data.calendarCode,
      day: 5,
      message: "Holiday note!",
      senderName: "Zoe",
    });
    expect(sealFallback.isError).toBe(false);
    expect(sealFallback.data.status).toBe("turnstile_fallback");
    expect(sealFallback.data.fallbackRequired).toBe(true);
    expect(sealFallback.data.prefilledWebUrl).toContain(`c=${created.data.calendarCode}`);
    expect(sealFallback.data.prefilledWebUrl).toContain("day=5");
  });

  it("forwards ephemeral session cookies and handles owner_key fallback + Turnstile detection in GeFeiSitesHttpAdapter", async () => {
    const seenCookies: Array<string | null> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const headers = new Headers(init?.headers);
      seenCookies.push(headers.get("cookie"));

      if (url.pathname === "/_p/calendar/rec") {
        // Simulate create response without owner_key + Set-Cookie session header
        return new Response(JSON.stringify({ id: "livecal001" }), {
          status: 200,
          headers: { "set-cookie": "gfs_sid=ephemeral123; Path=/; HttpOnly" },
        });
      }
      if (url.pathname === "/_p/calendar/rec/livecal001/owner_key") {
        return new Response(JSON.stringify({ owner_key: "secret_owner_abc" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "turnstile_required", message: "Human check failed" }), {
        status: 403,
      });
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

    const createRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "friends", recipientName: "Iris" }),
      }),
    );
    expect(createRes.status).toBe(201);
    const body = (await createRes.json()) as Record<string, any>;
    expect(body.calendarCode).toBe("livecal001");
    expect(body.ownerClaimUrl).toBe(
      "https://customadventcalendar.app/?c=livecal001#owner=secret_owner_abc",
    );
    // Second request (owner_key) received the forwarded session cookie!
    expect(seenCookies[1]).toContain("gfs_sid=ephemeral123");
  });
});
