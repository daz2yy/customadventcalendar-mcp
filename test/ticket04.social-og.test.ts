import { describe, expect, it } from "vitest";
import { DEMO_CALENDAR_CODE, SOCIAL_PLATFORMS } from "../src/types.js";
import { createTestHarness } from "./helpers.js";

describe("Ticket 04: Zero-OAuth Share Packs, privacy boundary, /s/{code} shortlinks & /og/{code} cards", () => {
  it("generates Share Packs for all 8 platforms & 3 intents while strictly sanitizing private gift text by default", async () => {
    const { callTool } = createTestHarness({ nowIso: "2026-12-02T12:00:00Z" });

    for (const platform of SOCIAL_PLATFORMS) {
      const res = await callTool("prepare_social_share", {
        calendarCode: DEMO_CALENDAR_CODE,
        platform,
        intent: "share_opened_gift",
        day: 1,
        language: "en",
      });
      expect(res.isError).toBe(false);
      expect(res.data.platform).toBe(platform);
      expect(res.data.shareUrl).toBe(
        `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=${platform}&day=1`,
      );
      expect(res.data.ogImageUrl).toBe(
        `https://mcp.customadventcalendar.app/og/${DEMO_CALENDAR_CODE}`,
      );
      expect(res.data.quoteIncluded).toBe(false);

      if (platform === "instagram" || platform === "tiktok") {
        expect(res.data.prefilledPostUrl).toBeNull();
        expect(res.data.sharingMode).toBe("copy_and_visual_card");
      } else {
        expect(res.data.prefilledPostUrl).toBeTruthy();
        expect(res.data.sharingMode).toBe("prefilled_intent_url");
      }

      // Default sanitized pack MUST NOT contain Day 1's private gift text
      const raw = JSON.stringify(res.data);
      expect(raw).not.toContain("cinnamon cocoa");
      expect(raw).not.toContain("gingerbread latte");
    }

    // Localized copy support (Spanish & Chinese)
    const esPack = await callTool("prepare_social_share", {
      calendarCode: DEMO_CALENDAR_CODE,
      platform: "whatsapp",
      intent: "invite_friends",
      language: "es",
    });
    expect(esPack.data.draftCopy).toContain("Calendario de Adviento");

    const zhPack = await callTool("prepare_social_share", {
      calendarCode: DEMO_CALENDAR_CODE,
      platform: "x",
      intent: "gift_recipient",
      language: "zh",
    });
    expect(zhPack.data.draftCopy).toContain("降临日历");
  });

  it("allows explicit includeUnlockedQuote ONLY for unlocked doors in draftCopy (never in URLs/OG), and rejects locked doors", async () => {
    const { app, callTool } = createTestHarness({ nowIso: "2026-12-02T12:00:00Z" });

    // Unlocked Day 1 with explicit opt-in -> quote appears ONLY in draftCopy, NEVER in shareUrl / prefilledPostUrl / ogImageUrl
    const unlockedQuote = await callTool("prepare_social_share", {
      calendarCode: DEMO_CALENDAR_CODE,
      platform: "x",
      intent: "share_opened_gift",
      day: 1,
      includeUnlockedQuote: true,
    });
    expect(unlockedQuote.isError).toBe(false);
    expect(unlockedQuote.data.quoteIncluded).toBe(true);
    expect(unlockedQuote.data.draftCopy).toContain("cinnamon cocoa");
    expect(unlockedQuote.data.shareUrl).not.toContain("cinnamon");
    expect(unlockedQuote.data.prefilledPostUrl).not.toContain("cinnamon");
    expect(unlockedQuote.data.ogImageUrl).not.toContain("cinnamon");

    // Locked Day 3 with includeUnlockedQuote=true -> strictly rejected (403 DOOR_LOCKED)
    const lockedRest = await app.fetch(
      new Request(
        `https://mcp.customadventcalendar.app/v1/calendars/${DEMO_CALENDAR_CODE}/share-pack`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            platform: "x",
            intent: "share_opened_gift",
            day: 3,
            includeUnlockedQuote: true,
          }),
        },
      ),
    );
    expect(lockedRest.status).toBe(403);
    const lockedErr = (await lockedRest.json()) as Record<string, any>;
    expect(lockedErr.error).toBe("DOOR_LOCKED");
    expect(JSON.stringify(lockedErr)).not.toContain("movie marathon");
  });

  it("routes /s/{code} crawlers to noindex dynamic OG HTML and browsers to 302 UTM redirect", async () => {
    const { app } = createTestHarness();

    // Social crawler (Twitterbot) gets 200 HTML with noindex + dynamic OG tags + zero gift text
    const crawlerRes = await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=x`, {
        headers: { "user-agent": "Twitterbot/1.0" },
      }),
    );
    expect(crawlerRes.status).toBe(200);
    expect(crawlerRes.headers.get("content-type")).toContain("text/html");
    expect(crawlerRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const html = await crawlerRes.text();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).toContain("Clara&#39;s 24-Day Advent Calendar");
    expect(html).toContain("/24 Wrapped");
    expect(html).toContain(`https://mcp.customadventcalendar.app/og/${DEMO_CALENDAR_CODE}`);
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).not.toContain("cinnamon cocoa");
    expect(html).not.toContain("movie marathon");

    // WhatsApp & Discord crawlers also receive dynamic OG HTML
    for (const ua of ["WhatsApp/2.24.0 A", "Mozilla/5.0 (compatible; Discordbot/2.0)", "TelegramBot"]) {
      const res = await app.fetch(
        new Request(`https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}`, {
          headers: { "user-agent": ua },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
    }

    // Human browser gets 302 redirect to main site with UTM + preserved day param
    const humanRes = await app.fetch(
      new Request(
        `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=whatsapp&day=2&evil=leak`,
        {
          headers: {
            "user-agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
          },
        },
      ),
    );
    expect(humanRes.status).toBe(302);
    expect(humanRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const loc = humanRes.headers.get("location")!;
    expect(loc).toBe(
      `https://customadventcalendar.app/?c=${DEMO_CALENDAR_CODE}&utm_source=social_share&utm_medium=whatsapp&day=2`,
    );
    expect(loc).not.toContain("evil=leak");
  });

  it("renders dynamic 1200x630 festive OG SVG card with theme, recipient, Golden badge, wrapped count, cache headers, and ZERO gift body text", async () => {
    const { app, store } = createTestHarness();

    const demoOg = await app.fetch(
      new Request(`https://mcp.customadventcalendar.app/og/${DEMO_CALENDAR_CODE}`),
    );
    expect(demoOg.status).toBe(200);
    expect(demoOg.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(demoOg.headers.get("cache-control")).toContain("max-age=");
    expect(demoOg.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    const svg = await demoOg.text();
    expect(svg).toContain('width="1200" height="630"');
    expect(svg).toContain("Clara&apos;s");
    expect(svg).toContain("GOLDEN EDITION");
    expect(svg).toContain("DEMO CALENDAR");
    expect(svg).toContain("13 / 24 Wrapped");
    expect(svg).not.toContain("cinnamon cocoa");
    expect(svg).not.toContain("movie marathon");

    // Also test a real non-Golden Royal Starlight calendar with XML-escaped name
    store.seedCalendar(
      {
        calendarCode: "ogtest0001",
        isDemo: false,
        mode: "solo",
        recipientName: "A&B <Kids>",
        creatorName: "Mom",
        theme: "royal-starlight",
        locale: "en",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [{ day: 1, bodyId: "b1", sender: "Mom", anonymous: false, sticker: "star" }],
        },
      },
      { b1: "PRIVATE_GIFT_NEVER_IN_OG" },
    );

    const realOg = await app.fetch(
      new Request("https://mcp.customadventcalendar.app/og/ogtest0001.svg"),
    );
    expect(realOg.status).toBe(200);
    const realSvg = await realOg.text();
    expect(realSvg).toContain("A&amp;B &lt;Kids&gt;");
    expect(realSvg).toContain("1 / 24 Wrapped");
    expect(realSvg).toContain("Royal Starlight");
    expect(realSvg).not.toContain("GOLDEN EDITION");
    expect(realSvg).not.toContain("PRIVATE_GIFT_NEVER_IN_OG");
  });
});
