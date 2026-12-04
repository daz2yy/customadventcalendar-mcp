import { describe, expect, it } from "vitest";
import { FixedClock } from "../src/adapters/clock.js";
import { GeFeiSitesHttpAdapter, idToScore } from "../src/adapters/gefeiSitesStore.js";
import { InMemoryRateLimiterAdapter } from "../src/adapters/rateLimiter.js";
import { createApp } from "../src/app.js";
import { sanitizeDoorMedia, sanitizeMediaAssetUrl } from "../src/domain/doorMedia.js";
import { DEMO_CALENDAR_CODE } from "../src/types.js";
import { CapturingTelemetrySink, createTestHarness } from "./helpers.js";

describe("Ticket 13: AI media Gift Door compatibility, URL sanitization & ADR-0005 zero-leakage", () => {
  it("returns sanitized media metadata + web_playback_url for unlocked audio(voice), audio(song+cover_url), image(card), and video(video) via MCP and REST", async () => {
    const { app, store, callTool, telemetry } = createTestHarness({
      nowIso: "2026-12-05T12:00:00Z",
    });

    store.seedCalendar(
      {
        calendarCode: "aimed00001",
        isDemo: false,
        mode: "friends",
        recipientName: "Clara",
        theme: "royal-starlight",
        locale: "en",
        seasonYear: 2026,
        isGolden: true,
        goldenFrom: "Friends",
        doorsByDay: {
          1: [
            {
              day: 1,
              bodyId: "b_voice",
              sender: "Maya",
              anonymous: false,
              sticker: "snowflake",
              label: "Santa Voice",
            },
          ],
          2: [
            {
              day: 2,
              bodyId: "b_song",
              sender: "Leo",
              anonymous: false,
              sticker: "star",
              label: "Custom Song",
            },
          ],
          3: [
            {
              day: 3,
              bodyId: "b_card",
              sender: "Hannah",
              anonymous: false,
              sticker: "lantern",
              label: "Snow Globe",
            },
          ],
          4: [
            {
              day: 4,
              bodyId: "b_video",
              sender: "Noah",
              anonymous: false,
              sticker: "gift",
              label: "5s Magic",
            },
          ],
          5: [
            {
              day: 5,
              bodyId: "b_text",
              sender: "Sofia",
              anonymous: false,
              sticker: "letter",
              label: "Plain Note",
            },
          ],
        },
      },
      {
        b_voice: {
          message: "Ho ho ho! Wishing you a cozy December!",
          media: {
            type: "audio",
            kind: "voice",
            url: "/_a/ai-voice-day1.mp3",
          },
        },
        b_song: {
          message: "Turn up the volume for your custom winter ballad!",
          media: {
            type: "audio",
            kind: "song",
            url: "https://customadventcalendar.app/_a/ai-song-day2.mp3",
            cover_url: "https://img.customadventcalendar.app/covers/song-day2.png",
          },
        },
        b_card: {
          message: "Made a storybook Christmas card just for you.",
          media: {
            type: "image",
            kind: "card",
            url: "https://img.customadventcalendar.app/cards/snowglobe-day3.webp",
          },
        },
        b_video: {
          message: "Watch the snow fall inside this 5-second animated card!",
          media: {
            type: "video",
            kind: "video",
            url: "/_a/ai-video-day4.mp4",
            cover_url: "/_a/ai-video-day4-poster.jpg",
          },
        },
        b_text: "Just a warm plain-text note with zero attachments.",
      },
    );

    // 1. Unlocked audio(voice) via MCP: relative /_a/... normalized to https://customadventcalendar.app/_a/...
    const d1 = await callTool("open_gift_door", { calendarCode: "aimed00001", day: 1 });
    expect(d1.isError).toBe(false);
    expect(d1.data.unlocked).toBe(true);
    expect(d1.data.doors[0].gifts[0]).toEqual({
      sender: "Maya",
      anonymous: false,
      sticker: "snowflake",
      label: "Santa Voice",
      message: "Ho ho ho! Wishing you a cozy December!",
      media: {
        media_type: "audio",
        media_kind: "voice",
        url: "https://customadventcalendar.app/_a/ai-voice-day1.mp3",
        web_playback_url:
          "https://customadventcalendar.app/?c=aimed00001&utm_source=mcp&utm_medium=open_door&day=1",
      },
    });
    expect(d1.data.doors[0].gifts[0].media).not.toHaveProperty("cover_url");
    expect(d1.data.webHooks.webUrl).toBe(
      "https://customadventcalendar.app/?c=aimed00001&utm_source=mcp&utm_medium=open_door&day=1",
    );
    expect(d1.data.webHooks.mediaPlaybackHint).toContain("https://customadventcalendar.app/?c=aimed00001");

    // 2. Unlocked audio(song with cover_url) via REST (/v1/...)
    const d2Rest = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/aimed00001/doors/2"),
    );
    expect(d2Rest.status).toBe(200);
    const d2Body = (await d2Rest.json()) as Record<string, any>;
    expect(d2Body.unlocked).toBe(true);
    expect(d2Body.doors[0].gifts[0].media).toEqual({
      media_type: "audio",
      media_kind: "song",
      url: "https://customadventcalendar.app/_a/ai-song-day2.mp3",
      cover_url: "https://img.customadventcalendar.app/covers/song-day2.png",
      web_playback_url:
        "https://customadventcalendar.app/?c=aimed00001&utm_source=api&utm_medium=open_door&day=2",
    });
    expect(d2Body.webHooks.mediaPlaybackHint).toContain("utm_source=api");

    // 3. Unlocked image(card) via MCP
    const d3 = await callTool("open_gift_door", { calendarCode: "aimed00001", day: 3 });
    expect(d3.isError).toBe(false);
    expect(d3.data.doors[0].gifts[0].media).toEqual({
      media_type: "image",
      media_kind: "card",
      url: "https://img.customadventcalendar.app/cards/snowglobe-day3.webp",
      web_playback_url:
        "https://customadventcalendar.app/?c=aimed00001&utm_source=mcp&utm_medium=open_door&day=3",
    });

    // 4. Unlocked video(video) with relative url & relative cover_url normalized
    const d4 = await callTool("open_gift_door", { calendarCode: "aimed00001", day: 4 });
    expect(d4.isError).toBe(false);
    expect(d4.data.doors[0].gifts[0].media).toEqual({
      media_type: "video",
      media_kind: "video",
      url: "https://customadventcalendar.app/_a/ai-video-day4.mp4",
      cover_url: "https://customadventcalendar.app/_a/ai-video-day4-poster.jpg",
      web_playback_url:
        "https://customadventcalendar.app/?c=aimed00001&utm_source=mcp&utm_medium=open_door&day=4",
    });

    // 5. Plain-text Gift Door 100% backward-compatible: NO media property, NO mediaPlaybackHint
    const d5 = await callTool("open_gift_door", { calendarCode: "aimed00001", day: 5 });
    expect(d5.isError).toBe(false);
    expect(d5.data.doors[0].gifts[0]).toEqual({
      sender: "Sofia",
      anonymous: false,
      sticker: "letter",
      label: "Plain Note",
      message: "Just a warm plain-text note with zero attachments.",
    });
    expect("media" in d5.data.doors[0].gifts[0]).toBe(false);
    expect("mediaPlaybackHint" in d5.data.webHooks).toBe(false);

    // 6. all_unlocked returns per-day web_playback_url for each media door and omits media on plain-text door
    const allRes = await callTool("open_gift_door", {
      calendarCode: "aimed00001",
      day: "all_unlocked",
    });
    expect(allRes.isError).toBe(false);
    expect(allRes.data.doors).toHaveLength(5);
    expect(allRes.data.doors[0].gifts[0].media.web_playback_url).toContain("day=1");
    expect(allRes.data.doors[1].gifts[0].media.web_playback_url).toContain("day=2");
    expect(allRes.data.doors[2].gifts[0].media.web_playback_url).toContain("day=3");
    expect(allRes.data.doors[3].gifts[0].media.web_playback_url).toContain("day=4");
    expect("media" in allRes.data.doors[4].gifts[0]).toBe(false);
    expect(allRes.data.webHooks.mediaPlaybackHint).toBeTruthy();

    // 7. Zero-PII telemetry guarantee: never log media URLs or cover_url
    const telemetryJson = JSON.stringify(telemetry.events);
    expect(telemetryJson).not.toContain("ai-voice-day1.mp3");
    expect(telemetryJson).not.toContain("ai-song-day2.mp3");
    expect(telemetryJson).not.toContain("snowglobe-day3.webp");
    expect(telemetryJson).not.toContain("ai-video-day4.mp4");
    expect(telemetryJson).not.toContain("aimed00001");
  });

  it("STRICT ADR-0005: NEVER leaks media, media_type, media_kind, url, or cover_url on locked Gift Doors or in get_calendar_status", async () => {
    const unlockCalls: Array<{ code: string; day: number; bodyId: string }> = [];
    const { app, store, callTool } = createTestHarness({
      nowIso: "2026-12-02T23:00:00Z", // Dec 2 in UTC & America/Los_Angeles, Dec 3 in Asia/Tokyo
      storeOptions: {
        onUnlockBodyAttempt: (code, day, bodyId) => {
          unlockCalls.push({ code, day, bodyId });
        },
      },
    });

    store.seedCalendar(
      {
        calendarCode: "lockm00001",
        isDemo: false,
        mode: "friends",
        recipientName: "Elena",
        theme: "alpine-village",
        locale: "en",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [{ day: 1, bodyId: "b_plain_d1", sender: "Ana", anonymous: false, sticker: "snowflake" }],
          3: [{ day: 3, bodyId: "b_secret_d3", sender: "Ben", anonymous: false, sticker: "star", label: "Surprise" }],
          24: [{ day: 24, bodyId: "b_secret_d24", sender: "Cara", anonymous: false, sticker: "gift", label: "Finale" }],
        },
      },
      {
        b_plain_d1: "Happy Dec 1st plain note!",
        b_secret_d3: {
          message: "SECRET_DEC3_SONG_NOTE",
          media: {
            type: "audio",
            kind: "song",
            url: "https://customadventcalendar.app/_a/top-secret-song-d3.mp3",
            cover_url: "https://img.customadventcalendar.app/secret-cover-d3.png",
          },
        },
        b_secret_d24: {
          message: "SECRET_DEC24_VIDEO_NOTE",
          media: {
            type: "video",
            kind: "video",
            url: "/_a/top-secret-video-d24.mp4",
            cover_url: "/_a/top-secret-poster-d24.jpg",
          },
        },
      },
    );

    const assertNoMediaLeak = (payload: unknown) => {
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain("top-secret-song-d3.mp3");
      expect(serialized).not.toContain("secret-cover-d3.png");
      expect(serialized).not.toContain("top-secret-video-d24.mp4");
      expect(serialized).not.toContain("top-secret-poster-d24.jpg");
      expect(serialized).not.toContain("SECRET_DEC3_SONG_NOTE");
      expect(serialized).not.toContain("SECRET_DEC24_VIDEO_NOTE");
      expect(serialized).not.toContain("media_type");
      expect(serialized).not.toContain("media_kind");
      expect(serialized).not.toContain("cover_url");
      expect(serialized).not.toContain("web_playback_url");
      expect(serialized).not.toContain("mediaPlaybackHint");
    };

    // 1. get_calendar_status (MCP + REST) NEVER fetches door bodies and NEVER leaks any media
    const statusMcp = await callTool("get_calendar_status", {
      calendarCode: "lockm00001",
      timezone: "UTC",
    });
    expect(statusMcp.isError).toBe(false);
    assertNoMediaLeak(statusMcp.data);

    const statusRest = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/lockm00001?timezone=UTC"),
    );
    expect(statusRest.status).toBe(200);
    assertNoMediaLeak(await statusRest.json());
    expect(unlockCalls).toHaveLength(0);

    // 2. open_gift_door on locked Day 3 (UTC & America/Los_Angeles) — MCP & REST
    const lockedD3Mcp = await callTool("open_gift_door", {
      calendarCode: "lockm00001",
      day: 3,
      timezone: "UTC",
    });
    expect(lockedD3Mcp.isError).toBe(false);
    expect(lockedD3Mcp.data.unlocked).toBe(false);
    expect(lockedD3Mcp.data.doors).toEqual([]);
    assertNoMediaLeak(lockedD3Mcp.data);

    const lockedD3Rest = await app.fetch(
      new Request(
        "https://mcp.customadventcalendar.app/v1/calendars/lockm00001/doors/3?timezone=America/Los_Angeles",
      ),
    );
    expect(lockedD3Rest.status).toBe(200);
    const lockedD3RestData = (await lockedD3Rest.json()) as Record<string, any>;
    expect(lockedD3RestData.unlocked).toBe(false);
    assertNoMediaLeak(lockedD3RestData);

    // 3. open_gift_door day="all_unlocked" in UTC returns only Days 1 & 2 (plain text), zero leakage of locked Days 3 & 24
    const allUtc = await callTool("open_gift_door", {
      calendarCode: "lockm00001",
      day: "all_unlocked",
      timezone: "UTC",
    });
    expect(allUtc.isError).toBe(false);
    expect(allUtc.data.doors.map((d: { day: number }) => d.day)).toEqual([1, 2]);
    assertNoMediaLeak(allUtc.data);
    expect(unlockCalls.some((c) => c.day >= 3)).toBe(false);

    // 4. Timezone unlock boundary: in Asia/Tokyo it IS Dec 3 -> Day 3 unlocks cleanly with media, while Day 24 stays locked!
    const tokyoD3 = await callTool("open_gift_door", {
      calendarCode: "lockm00001",
      day: "today",
      timezone: "Asia/Tokyo",
    });
    expect(tokyoD3.isError).toBe(false);
    expect(tokyoD3.data.unlocked).toBe(true);
    expect(tokyoD3.data.resolvedDay).toBe(3);
    expect(tokyoD3.data.doors[0].gifts[0].media).toEqual({
      media_type: "audio",
      media_kind: "song",
      url: "https://customadventcalendar.app/_a/top-secret-song-d3.mp3",
      cover_url: "https://img.customadventcalendar.app/secret-cover-d3.png",
      web_playback_url:
        "https://customadventcalendar.app/?c=lockm00001&utm_source=mcp&utm_medium=open_door&day=3",
    });
    expect(JSON.stringify(tokyoD3.data)).not.toContain("top-secret-video-d24.mp4");
    expect(unlockCalls.some((c) => c.day === 24)).toBe(false);

    // 5. Before Dec 1 of future season (2027) -> day="today" and day="all_unlocked" leak nothing
    const { store: preStore, callTool: preCallTool } = createTestHarness({
      nowIso: "2026-11-28T12:00:00Z",
    });
    preStore.seedCalendar(
      {
        calendarCode: "predec0001",
        isDemo: false,
        mode: "solo",
        recipientName: "Sam",
        creatorName: "Pat",
        theme: "nordic-forest",
        locale: "en",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [{ day: 1, bodyId: "b_pre1", sender: "Pat", anonymous: false, sticker: "pine" }],
        },
      },
      {
        b_pre1: {
          message: "SECRET_PRE_DEC_VOICE",
          media: { type: "audio", kind: "voice", url: "/_a/secret-pre-dec.mp3" },
        },
      },
    );
    const preToday = await preCallTool("open_gift_door", {
      calendarCode: "predec0001",
      day: "today",
    });
    expect(preToday.data.unlocked).toBe(false);
    expect(JSON.stringify(preToday.data)).not.toContain("secret-pre-dec.mp3");
    expect(JSON.stringify(preToday.data)).not.toContain("media_type");
  });

  it("rejects malformed or unsafe media URLs and invalid type/kind pairs cleanly without breaking plain-text delivery", async () => {
    const MAIN_ORIGIN = "https://customadventcalendar.app";
    const PUBLIC_ORIGIN = "https://mcp.customadventcalendar.app";
    const WEB_PLAYBACK = "https://customadventcalendar.app/?c=test000001&utm_source=mcp&utm_medium=open_door&day=1";

    // Direct unit checks on sanitizeMediaAssetUrl
    const unsafeUrls: unknown[] = [
      "",
      "   ",
      123,
      null,
      undefined,
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "data:audio/mpeg;base64,AAAA",
      "blob:https://customadventcalendar.app/123",
      "file:///etc/passwd",
      "http://customadventcalendar.app/_a/downgraded.mp3",
      "http://img.customadventcalendar.app/downgraded.png",
      "https://evil.example.com/_a/phish.mp3",
      "https://customadventcalendar.app.evil.com/_a/spoof.mp3",
      "https://notcustomadventcalendar.app/_a/spoof.mp3",
      "//evil.example.com/_a/proto-relative.mp3",
      "/_a/",
      "/_p/door-body/rec/body000001",
      "/_a/../_p/door-body/rec/body000001",
      "/_a/%2e%2e/_p/door-body/rec/body000001",
      "/_a/foo\\..\\bar.mp3",
      "/_a/has space.mp3",
      "/_a/has\nnewline.mp3",
      "https://customadventcalendar.app/?c=DEMO2-XMAS6",
      "https://customadventcalendar.app/_p/calendar/rec/DEMO2-XMAS6",
      "https://customadventcalendar.app:8443/_a/port.mp3",
      "https://user:pass@img.customadventcalendar.app/card.png",
      "https://img.customadventcalendar.app/",
      "https://img.customadventcalendar.app/_p/internal",
      "https://mcp.customadventcalendar.app/v1/calendars/DEMO2-XMAS6",
      "relative/without/leading/slash.mp3",
    ];

    for (const badUrl of unsafeUrls) {
      expect(sanitizeMediaAssetUrl(badUrl, MAIN_ORIGIN, PUBLIC_ORIGIN)).toBeUndefined();
    }

    // Valid site-hosted URLs
    expect(sanitizeMediaAssetUrl("/_a/voice-1.mp3", MAIN_ORIGIN, PUBLIC_ORIGIN)).toBe(
      "https://customadventcalendar.app/_a/voice-1.mp3",
    );
    expect(
      sanitizeMediaAssetUrl("https://customadventcalendar.app/_a/song-1.mp3", MAIN_ORIGIN, PUBLIC_ORIGIN),
    ).toBe("https://customadventcalendar.app/_a/song-1.mp3");
    expect(
      sanitizeMediaAssetUrl("https://img.customadventcalendar.app/cards/c1.webp", MAIN_ORIGIN, PUBLIC_ORIGIN),
    ).toBe("https://img.customadventcalendar.app/cards/c1.webp");

    // Invalid (type, kind) pairs & malformed structures
    expect(
      sanitizeDoorMedia(
        { type: "audio", kind: "card", url: "/_a/mismatch.mp3" },
        { mainSiteOrigin: MAIN_ORIGIN, publicOrigin: PUBLIC_ORIGIN, webPlaybackUrl: WEB_PLAYBACK },
      ),
    ).toBeUndefined();
    expect(
      sanitizeDoorMedia(
        { type: "image", kind: "song", url: "/_a/mismatch.png" },
        { mainSiteOrigin: MAIN_ORIGIN, publicOrigin: PUBLIC_ORIGIN, webPlaybackUrl: WEB_PLAYBACK },
      ),
    ).toBeUndefined();
    expect(
      sanitizeDoorMedia(
        { type: "executable", kind: "voice", url: "/_a/bad.exe" },
        { mainSiteOrigin: MAIN_ORIGIN, publicOrigin: PUBLIC_ORIGIN, webPlaybackUrl: WEB_PLAYBACK },
      ),
    ).toBeUndefined();
    expect(
      sanitizeDoorMedia("{not-valid-json", {
        mainSiteOrigin: MAIN_ORIGIN,
        publicOrigin: PUBLIC_ORIGIN,
        webPlaybackUrl: WEB_PLAYBACK,
      }),
    ).toBeUndefined();

    // Extra / unknown fields on raw media (e.g. prompt, provider_url, job_id) MUST be stripped
    const stripped = sanitizeDoorMedia(
      {
        type: "audio",
        kind: "voice",
        url: "/_a/voice-clean.mp3",
        prompt: "SECRET_INTERNAL_PROMPT",
        provider_url: "https://kie.ai/private/job-123.mp3",
        job_id: "job_secret_999",
      },
      { mainSiteOrigin: MAIN_ORIGIN, publicOrigin: PUBLIC_ORIGIN, webPlaybackUrl: WEB_PLAYBACK },
    );
    expect(stripped).toEqual({
      media_type: "audio",
      media_kind: "voice",
      url: "https://customadventcalendar.app/_a/voice-clean.mp3",
      web_playback_url: WEB_PLAYBACK,
    });
    expect(JSON.stringify(stripped)).not.toContain("SECRET_INTERNAL_PROMPT");
    expect(JSON.stringify(stripped)).not.toContain("kie.ai");
    expect(JSON.stringify(stripped)).not.toContain("job_secret_999");

    // End-to-end open_gift_door behavior with malformed primary URL vs unsafe cover_url
    const { store, callTool } = createTestHarness({ nowIso: "2026-12-03T12:00:00Z" });
    store.seedCalendar(
      {
        calendarCode: "sanit00001",
        isDemo: false,
        mode: "friends",
        recipientName: "Alex",
        theme: "alpine-village",
        locale: "en",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [{ day: 1, bodyId: "b_bad_primary", sender: "Sam", anonymous: false, sticker: "gift" }],
          2: [{ day: 2, bodyId: "b_bad_cover", sender: "Jo", anonymous: false, sticker: "star" }],
        },
      },
      {
        b_bad_primary: {
          message: "Safe text note preserved even if media URL is rejected.",
          media: {
            type: "audio",
            kind: "voice",
            url: "https://evil.example.com/payload.mp3",
          },
        },
        b_bad_cover: {
          message: "Valid song kept while unsafe cover_url is stripped!",
          media: {
            type: "audio",
            kind: "song",
            url: "/_a/valid-song.mp3",
            cover_url: "javascript:alert(1)",
          },
        },
      },
    );

    const d1 = await callTool("open_gift_door", { calendarCode: "sanit00001", day: 1 });
    expect(d1.isError).toBe(false);
    expect(d1.data.doors[0].gifts[0].message).toBe(
      "Safe text note preserved even if media URL is rejected.",
    );
    expect("media" in d1.data.doors[0].gifts[0]).toBe(false);
    expect("mediaPlaybackHint" in d1.data.webHooks).toBe(false);
    expect(JSON.stringify(d1.data)).not.toContain("evil.example.com");

    const d2 = await callTool("open_gift_door", { calendarCode: "sanit00001", day: 2 });
    expect(d2.isError).toBe(false);
    expect(d2.data.doors[0].gifts[0].media).toEqual({
      media_type: "audio",
      media_kind: "song",
      url: "https://customadventcalendar.app/_a/valid-song.mp3",
      web_playback_url:
        "https://customadventcalendar.app/?c=sanit00001&utm_source=mcp&utm_medium=open_door&day=2",
    });
    expect("cover_url" in d2.data.doors[0].gifts[0].media).toBe(false);
    expect(JSON.stringify(d2.data)).not.toContain("javascript:");
  });

  it("integrates cleanly over GeFeiSitesHttpAdapter wire format (JSON-stringified media + door-tag isolation + OpenAPI/MCP metadata)", async () => {
    const tagDay1 = "0000tagm01";
    const tagDay10 = "0000tagm10";
    const checkedBodyIds: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const p = url.pathname;
      const scope = url.searchParams.get("scope");

      if (p === "/_p/calendar/rec/wirem00001") {
        return new Response(
          JSON.stringify({
            id: "wirem00001",
            created_at: Date.UTC(2026, 10, 20),
            data: { host: "Mina", theme: "royal-starlight", mode: "friends", season_year: 2026 },
          }),
          { status: 200 },
        );
      }
      if (p === "/_p/calendar/board" && scope === "rec:wirem00001") {
        return new Response(
          JSON.stringify({
            entries: [{ score: idToScore(tagDay1) }, { score: idToScore(tagDay10) }],
          }),
          { status: 200 },
        );
      }
      if (p.endsWith("/board")) {
        return new Response(JSON.stringify({ entries: [] }), { status: 200 });
      }
      if (p === `/_p/door-tag/rec/${tagDay1}`) {
        return new Response(
          JSON.stringify({
            id: tagDay1,
            data: {
              cid: "wirem00001",
              day: 1,
              sender: "Kai",
              anon: false,
              sticker: "star",
              body_id: "0000bcard1",
              // Unexpected media fields on door-tag MUST be ignored by get_calendar_status
              media: { type: "image", kind: "card", url: "/_a/should-not-leak-via-tag.png" },
              media_url: "https://customadventcalendar.app/_a/should-not-leak-via-tag.png",
            },
          }),
          { status: 200 },
        );
      }
      if (p === `/_p/door-tag/rec/${tagDay10}`) {
        return new Response(
          JSON.stringify({
            id: tagDay10,
            data: {
              cid: "wirem00001",
              day: 10,
              sender: "Lina",
              anon: false,
              sticker: "gift",
              body_id: "0000block1",
              media: { type: "video", kind: "video", url: "/_a/locked-tag-leak.mp4" },
            },
          }),
          { status: 200 },
        );
      }
      if (p === "/_p/door-body/rec/0000bcard1/check") {
        checkedBodyIds.push("0000bcard1");
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              msg: "A glowing snow-globe card!",
              media: JSON.stringify({
                type: "image",
                kind: "card",
                url: "/_a/wire-card-1.png",
              }),
            },
          }),
          { status: 200 },
        );
      }
      if (p === "/_p/door-body/rec/0000block1/check") {
        checkedBodyIds.push("0000block1");
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              msg: "NEVER_FETCH_LOCKED_DAY_10",
              media: {
                type: "video",
                kind: "video",
                url: "/_a/locked-video-10.mp4",
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    };

    const clock = new FixedClock("2026-12-02T12:00:00Z");
    const telemetry = new CapturingTelemetrySink();
    const app = createApp({
      store: new GeFeiSitesHttpAdapter({
        upstreamOrigin: "https://customadventcalendar.app",
        fetchImpl: mockFetch,
      }),
      clock,
      rateLimiter: new InMemoryRateLimiterAdapter(clock),
      telemetry,
    });

    // get_calendar_status strips unexpected media fields on door-tag and never checks door-body
    const statusRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/wirem00001"),
    );
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    expect(statusText).not.toContain("should-not-leak-via-tag.png");
    expect(statusText).not.toContain("locked-tag-leak.mp4");
    expect(checkedBodyIds).toEqual([]);

    // Unlocked Day 1 returns parsed JSON-stringified media normalized to https://customadventcalendar.app
    const day1Res = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/wirem00001/doors/1"),
    );
    expect(day1Res.status).toBe(200);
    const day1Data = (await day1Res.json()) as Record<string, any>;
    expect(day1Data.doors[0].gifts[0].media).toEqual({
      media_type: "image",
      media_kind: "card",
      url: "https://customadventcalendar.app/_a/wire-card-1.png",
      web_playback_url:
        "https://customadventcalendar.app/?c=wirem00001&utm_source=api&utm_medium=open_door&day=1",
    });

    // Locked Day 10 never fetches /_p/door-body/rec/0000block1/check
    const day10Res = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/v1/calendars/wirem00001/doors/10"),
    );
    expect(day10Res.status).toBe(200);
    const day10Data = (await day10Res.json()) as Record<string, any>;
    expect(day10Data.unlocked).toBe(false);
    expect(JSON.stringify(day10Data)).not.toContain("locked-video-10.mp4");
    expect(checkedBodyIds).toEqual(["0000bcard1"]);

    // Demo Calendar remains 100% backward-compatible (plain-text doors)
    const demoDay1 = await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/v1/calendars/${DEMO_CALENDAR_CODE}/doors/1`),
    );
    expect(demoDay1.status).toBe(200);
    const demoData = (await demoDay1.json()) as Record<string, any>;
    expect(demoData.unlocked).toBe(true);
    expect("media" in demoData.doors[0].gifts[0]).toBe(false);

    // OpenAPI 3.1 schema & MCP tool descriptions document optional SanitizedDoorMedia
    const openapiRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/openapi.json"),
    );
    const spec = (await openapiRes.json()) as Record<string, any>;
    expect(spec.components?.schemas?.SanitizedDoorMedia?.properties?.media_type?.enum).toEqual([
      "audio",
      "image",
      "video",
    ]);
    expect(spec.components?.schemas?.SanitizedDoorMedia?.properties?.media_kind?.enum).toEqual([
      "voice",
      "song",
      "card",
      "video",
    ]);
    expect(
      spec.components?.schemas?.SanitizedDoorMedia?.properties?.web_playback_url,
    ).toBeDefined();

    const toolsRes = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    const toolsJson = (await toolsRes.json()) as Record<string, any>;
    const openTool = toolsJson.result.tools.find(
      (t: { name: string }) => t.name === "open_gift_door",
    );
    expect(openTool.description).toContain("web_playback_url");
    expect(openTool.description).toContain("media_type");
  });
});
