import { describe, expect, it } from "vitest";
import { DEMO_CALENDAR_CODE } from "../src/types.js";
import { createTestHarness } from "./helpers.js";

describe("Ticket 02: Dynamic season_year Unlock Gate & open_gift_door anti-spoiler loop", () => {
  it("enforces Dec 2 UTC unlock boundary and NEVER calls store.unlockDoorBody for locked doors", async () => {
    const unlockedCalls: Array<{ code: string; day: number; bodyId: string }> = [];
    const { store, callTool } = createTestHarness({
      nowIso: "2026-12-02T12:00:00Z",
      storeOptions: {
        onUnlockBodyAttempt: (code, day, bodyId) => {
          unlockedCalls.push({ code, day, bodyId });
          if (day > 2) {
            throw new Error(`ANTI_SPOILER_VIOLATION: attempted to fetch locked door ${day}`);
          }
        },
      },
    });

    store.seedCalendar(
      {
        calendarCode: "gate000001",
        isDemo: false,
        mode: "friends",
        recipientName: "Liam",
        theme: "alpine-village",
        locale: "en",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [
            { day: 1, bodyId: "b01a", sender: "Ana", anonymous: false, sticker: "snowflake", label: "Day One" },
            { day: 1, bodyId: "b01b", sender: "Secret Snowman", anonymous: true, sticker: "cocoa" },
          ],
          2: [{ day: 2, bodyId: "b02", sender: "Ben", anonymous: false, sticker: "lantern" }],
          3: [{ day: 3, bodyId: "b03", sender: "Cara", anonymous: false, sticker: "star" }],
        },
      },
      {
        b01a: "Happy Dec 1st from Ana!",
        b01b: "Cozy wishes from your Secret Snowman!",
        b02: "Happy Dec 2nd from Ben!",
        b03: "FUTURE_SPOILER_DAY_3",
      },
    );

    // Day 1 unlocked -> returns both Friends Fill messages + web return hooks with utm_source=mcp
    const d1 = await callTool("open_gift_door", { calendarCode: "gate000001", day: 1 });
    expect(d1.isError).toBe(false);
    expect(d1.data.unlocked).toBe(true);
    expect(d1.data.doors[0].gifts).toHaveLength(2);
    expect(d1.data.doors[0].gifts[0].message).toBe("Happy Dec 1st from Ana!");
    expect(d1.data.doors[0].gifts[1].sender).toBe("Secret Snowman");
    expect(d1.data.webHooks.webUrl).toContain("utm_source=mcp");
    expect(d1.data.webHooks.storyPngHint).toContain("1080×1920");
    expect(d1.data.webHooks.keepsakePngHint).toContain("1080×1080");
    expect(d1.data.webHooks.fillOneBackHint).toContain("Fill One Back");
    expect(d1.data.webHooks.icsReminderHint).toContain(".ics");

    // Day 3 locked -> returns non-spoiler countdown and NEVER reads body b03
    const d3 = await callTool("open_gift_door", { calendarCode: "gate000001", day: 3 });
    expect(d3.isError).toBe(false);
    expect(d3.data.unlocked).toBe(false);
    expect(d3.data.doors).toEqual([]);
    expect(d3.data.countdownText).toContain("Unlocks in");
    expect(JSON.stringify(d3.data)).not.toContain("FUTURE_SPOILER_DAY_3");
    expect(unlockedCalls.some((c) => c.day === 3)).toBe(false);

    // all_unlocked returns ONLY Days 1 & 2, never Day 3
    const allRes = await callTool("open_gift_door", {
      calendarCode: "gate000001",
      day: "all_unlocked",
    });
    expect(allRes.isError).toBe(false);
    expect(allRes.data.doors.map((d: { day: number }) => d.day)).toEqual([1, 2]);
    expect(JSON.stringify(allRes.data)).not.toContain("FUTURE_SPOILER_DAY_3");
  });

  it("handles IANA timezone boundary accurately (2026-12-02T23:00:00Z is Dec 3 in Asia/Tokyo and Dec 2 in America/Los_Angeles)", async () => {
    const { app, callTool } = createTestHarness({
      nowIso: "2026-12-02T23:00:00Z",
    });

    // In Asia/Tokyo (UTC+9), it is 2026-12-03 08:00 -> Day 3 IS unlocked, "today" is Day 3
    const tokyoToday = await callTool("open_gift_door", {
      calendarCode: DEMO_CALENDAR_CODE,
      day: "today",
      timezone: "Asia/Tokyo",
    });
    expect(tokyoToday.isError).toBe(false);
    expect(tokyoToday.data.unlocked).toBe(true);
    expect(tokyoToday.data.resolvedDay).toBe(3);
    expect(tokyoToday.data.doors[0].gifts[0].message).toContain("movie marathon");

    // In America/Los_Angeles (UTC-8), it is 2026-12-02 15:00 -> Day 3 is STILL LOCKED, "today" is Day 2
    const laDay3 = await callTool("open_gift_door", {
      calendarCode: DEMO_CALENDAR_CODE,
      day: 3,
      timezone: "America/Los_Angeles",
    });
    expect(laDay3.isError).toBe(false);
    expect(laDay3.data.unlocked).toBe(false);
    expect(JSON.stringify(laDay3.data)).not.toContain("movie marathon");

    const laTodayRest = await app.fetch(
      new Request(
        `https://mcp.customadventcalendar.app/v1/calendars/${DEMO_CALENDAR_CODE}/doors/today?timezone=America/Los_Angeles`,
      ),
    );
    expect(laTodayRest.status).toBe(200);
    const laTodayBody = (await laTodayRest.json()) as Record<string, any>;
    expect(laTodayBody.resolvedDay).toBe(2);
    expect(laTodayBody.unlocked).toBe(true);
  });

  it("unlocks all 24 doors on Dec 25 and next year, locks all doors before Dec 1 of future season, and rejects forged timezones", async () => {
    const { store, clock, callTool } = createTestHarness({
      nowIso: "2026-12-25T00:01:00Z",
    });

    store.seedCalendar(
      {
        calendarCode: "yr20270001",
        isDemo: false,
        mode: "solo",
        recipientName: "Future Friend",
        creatorName: "Sam",
        theme: "royal-starlight",
        locale: "en",
        seasonYear: 2027,
        isGolden: false,
        doorsByDay: {
          1: [{ day: 1, bodyId: "b2027_1", sender: "Sam", anonymous: false, sticker: "gift" }],
        },
      },
      { b2027_1: "SECRET_2027_GIFT" },
    );

    // Dec 25, 2026 -> 2026 Demo Calendar has all 24 doors unlocked
    const dec25All = await callTool("open_gift_door", {
      calendarCode: DEMO_CALENDAR_CODE,
      day: "all_unlocked",
    });
    expect(dec25All.data.unlocked).toBe(true);
    expect(dec25All.data.doors).toHaveLength(24);
    expect(dec25All.data.doors[23].gifts[0].message).toContain("Happy Christmas Eve");

    // Dec 25, 2026 -> 2027 future-season calendar is completely locked!
    const futureLocked = await callTool("open_gift_door", {
      calendarCode: "yr20270001",
      day: 1,
    });
    expect(futureLocked.data.unlocked).toBe(false);
    expect(JSON.stringify(futureLocked.data)).not.toContain("SECRET_2027_GIFT");

    // Advance to Jan 1, 2028 -> 2027 calendar is fully unlocked cross-year
    clock.set("2028-01-01T00:00:00Z");
    const nextYearOpen = await callTool("open_gift_door", {
      calendarCode: "yr20270001",
      day: 1,
    });
    expect(nextYearOpen.data.unlocked).toBe(true);
    expect(nextYearOpen.data.doors[0].gifts[0].message).toBe("SECRET_2027_GIFT");

    // Forged / invalid timezones rejected
    for (const badTz of ["+14:00", "UTC+14", "GMT+12", "Etc/GMT-14", "Mars/Olympus"]) {
      const res = await callTool("open_gift_door", {
        calendarCode: DEMO_CALENDAR_CODE,
        day: 1,
        timezone: badTz,
      });
      expect(res.isError).toBe(true);
      expect(res.data.error).toBe("INVALID_TIMEZONE");
    }
  });
});
