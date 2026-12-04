import { describe, expect, it } from "vitest";
import { GeFeiSitesHttpAdapter, idToScore } from "../src/adapters/gefeiSitesStore.js";

interface RecordedRequest {
  method: string;
  pathname: string;
  origin: string | null;
  referer: string | null;
  cookie: string | null;
}

describe("GeFeiSitesHttpAdapter upstream origin/referer & session cookie bootstrap", () => {
  const UPSTREAM = "https://customadventcalendar.app";

  function createStrictUpstreamMock() {
    const requests: RecordedRequest[] = [];
    let sessionSeq = 0;

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const origin = headers.get("origin");
      const referer = headers.get("referer");
      const cookie = headers.get("cookie");

      requests.push({
        method,
        pathname: url.pathname,
        origin,
        referer,
        cookie,
      });

      // Mirror live GeFeiSites same-site Origin enforcement on all /_p/* POSTs
      if (method === "POST") {
        if (origin !== UPSTREAM || referer !== `${UPSTREAM}/`) {
          return new Response(
            JSON.stringify({
              error: "origin",
              message: "Requests must come from this site",
            }),
            {
              status: 403,
              headers: { "content-type": "application/json; charset=utf-8" },
            },
          );
        }

        // Mirror live GeFeiSites cookie session bootstrap (no_session -> Set-Cookie: gf_vid)
        if (!cookie || !cookie.includes("gf_vid=")) {
          sessionSeq += 1;
          return new Response(
            JSON.stringify({
              error: "no_session",
              message: "Please retry",
            }),
            {
              status: 403,
              headers: {
                "content-type": "application/json; charset=utf-8",
                "set-cookie": `gf_vid=sess_${sessionSeq}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`,
              },
            },
          );
        }
      }

      if (method === "POST" && url.pathname === "/_p/calendar/rec") {
        const parsedBody = init?.body
          ? (JSON.parse(String(init.body)) as { data?: Record<string, unknown> })
          : {};
        const allowedFields = new Set(["host", "theme", "mode", "tz", "locale", "maker", "parent"]);
        for (const key of Object.keys(parsedBody.data ?? {})) {
          if (!allowedFields.has(key)) {
            return new Response(
              JSON.stringify({
                error: "bad_request",
                message: `data.${key} is not a known field`,
              }),
              { status: 400 },
            );
          }
        }
        return new Response(JSON.stringify({ id: "cal0000001" }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie": "gf_d1b=bookmark_cal1; Path=/; HttpOnly; Secure; SameSite=Lax",
          },
        });
      }

      if (method === "POST" && url.pathname === "/_p/calendar/rec/cal0000001/owner_key") {
        return new Response(JSON.stringify({ owner_key: "owner_secret_001" }), { status: 200 });
      }

      if (method === "POST" && url.pathname === "/_p/door-body/rec") {
        return new Response(JSON.stringify({ id: "body000001" }), {
          status: 200,
          headers: {
            "set-cookie": "gf_d1b=bookmark_body1; Path=/; HttpOnly; Secure; SameSite=Lax",
          },
        });
      }

      if (method === "POST" && url.pathname === "/_p/cal-map/rec") {
        return new Response(JSON.stringify({ id: "map0000001" }), { status: 200 });
      }

      if (method === "POST" && url.pathname === "/_p/cal-map/score") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      if (method === "POST" && url.pathname === "/_p/door-tag/rec") {
        return new Response(JSON.stringify({ id: "tag0000001" }), { status: 200 });
      }

      if (method === "POST" && url.pathname === "/_p/calendar/score") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      if (method === "POST" && url.pathname === "/_p/door-body/rec/body000001/check") {
        const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        if (parsedBody.field === "pw" && parsedBody.value === "door-cal0000001-1") {
          return new Response(
            JSON.stringify({ ok: true, data: { msg: "Warm holiday cocoa awaits!" } }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ ok: false }), { status: 403 });
      }

      if (method === "GET" && url.pathname === "/_p/calendar/rec/cal0000001") {
        sessionSeq += 1;
        return new Response(
          JSON.stringify({
            id: "cal0000001",
            created_at: Date.UTC(2026, 10, 20),
            data: { host: "Clara", theme: "alpine-village", mode: "friends", season_year: 2026 },
          }),
          {
            status: 200,
            headers: {
              "set-cookie": `gf_vid=sess_get_${sessionSeq}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`,
            },
          },
        );
      }

      if (method === "GET" && url.pathname === "/_p/calendar/board") {
        const scope = url.searchParams.get("scope");
        if (scope === "rec:cal0000001") {
          return new Response(
            JSON.stringify({ entries: [{ score: idToScore("tag0000001") }] }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ entries: [] }), { status: 200 });
      }

      if (method === "GET" && url.pathname === "/_p/door-tag/rec/tag0000001") {
        return new Response(
          JSON.stringify({
            id: "tag0000001",
            data: {
              cid: "cal0000001",
              day: 1,
              sender: "Nora",
              anon: false,
              sticker: "cocoa",
              body_id: "body000001",
            },
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    };

    return { fetchImpl, requests };
  }

  it("sends same-site origin & referer headers and bootstraps session cookies on createCalendar (solo with doors)", async () => {
    const { fetchImpl, requests } = createStrictUpstreamMock();
    const adapter = new GeFeiSitesHttpAdapter({
      upstreamOrigin: `${UPSTREAM}/`,
      fetchImpl,
    });

    const created = await adapter.createCalendar({
      mode: "solo",
      recipientName: "Clara",
      creatorName: "Nora",
      theme: "alpine-village",
      locale: "en",
      seasonYear: 2026,
      doors: [{ day: 1, message: "Warm holiday cocoa awaits!", sticker: "cocoa", label: "Day 1" }],
    });

    expect(created).toEqual({
      calendarCode: "cal0000001",
      ownerKey: "owner_secret_001",
      sealedDoorsCount: 1,
    });

    const postReqs = requests.filter((r) => r.method === "POST");
    expect(postReqs.length).toBe(6); // 1 no_session + 5 succeeded POSTs
    for (const req of postReqs) {
      expect(req.origin).toBe(UPSTREAM);
      expect(req.referer).toBe(`${UPSTREAM}/`);
    }

    // First POST has no cookie (triggers no_session bootstrap), retry and all subsequent POSTs carry gf_vid
    expect(postReqs[0]?.pathname).toBe("/_p/calendar/rec");
    expect(postReqs[0]?.cookie).toBeNull();
    expect(postReqs[1]?.pathname).toBe("/_p/calendar/rec");
    expect(postReqs[1]?.cookie).toContain("gf_vid=sess_1");
    expect(postReqs[2]?.pathname).toBe("/_p/calendar/rec/cal0000001/owner_key");
    expect(postReqs[2]?.cookie).toContain("gf_vid=sess_1");
    expect(postReqs[2]?.cookie).toContain("gf_d1b=bookmark_cal1");
  });

  it("sends same-site origin & referer headers and bootstraps session cookies on sealFriendsDoor", async () => {
    const { fetchImpl, requests } = createStrictUpstreamMock();
    const adapter = new GeFeiSitesHttpAdapter({
      upstreamOrigin: UPSTREAM,
      fetchImpl,
    });

    const sealed = await adapter.sealFriendsDoor({
      calendarCode: "cal0000001",
      day: 1,
      message: "Warm holiday cocoa awaits!",
      sender: "Nora",
      anonymous: false,
      sticker: "cocoa",
      label: "Day 1",
    });

    expect(sealed).toEqual({
      tagId: "tag0000001",
      bodyId: "body000001",
    });

    const postReqs = requests.filter((r) => r.method === "POST");
    expect(postReqs.map((r) => r.pathname)).toEqual([
      "/_p/door-body/rec",
      "/_p/door-body/rec",
      "/_p/door-tag/rec",
      "/_p/calendar/score",
    ]);
    for (const req of postReqs) {
      expect(req.origin).toBe(UPSTREAM);
      expect(req.referer).toBe(`${UPSTREAM}/`);
    }
    expect(postReqs[0]?.cookie).toBeNull();
    expect(postReqs[1]?.cookie).toContain("gf_vid=sess_1");
    expect(postReqs[2]?.cookie).toContain("gf_d1b=bookmark_body1");
  });

  it("sends same-site origin & referer and bootstraps/reuses session cookies on unlockDoorBody", async () => {
    // 1. Standalone unlockDoorBody call without prior GET -> bootstraps gf_vid via no_session retry
    const standalone = createStrictUpstreamMock();
    const standaloneAdapter = new GeFeiSitesHttpAdapter({
      upstreamOrigin: UPSTREAM,
      fetchImpl: standalone.fetchImpl,
    });

    const body1 = await standaloneAdapter.unlockDoorBody("cal0000001", 1, "body000001");
    expect(body1).toEqual({ message: "Warm holiday cocoa awaits!" });
    expect(standalone.requests.map((r) => r.pathname)).toEqual([
      "/_p/door-body/rec/body000001/check",
      "/_p/door-body/rec/body000001/check",
    ]);
    for (const req of standalone.requests) {
      expect(req.origin).toBe(UPSTREAM);
      expect(req.referer).toBe(`${UPSTREAM}/`);
    }
    expect(standalone.requests[0]?.cookie).toBeNull();
    expect(standalone.requests[1]?.cookie).toContain("gf_vid=sess_1");

    // 2. Subsequent unlockDoorBody reuses session cookie without extra no_session roundtrip
    const body2 = await standaloneAdapter.unlockDoorBody("cal0000001", 1, "body000001");
    expect(body2).toEqual({ message: "Warm holiday cocoa awaits!" });
    expect(standalone.requests).toHaveLength(3);
    expect(standalone.requests[2]?.cookie).toContain("gf_vid=sess_1");

    // 3. After getCalendarSnapshot(), unlockDoorBody reuses gf_vid captured from GET in 1 POST
    const snapshotThenUnlock = createStrictUpstreamMock();
    const readAdapter = new GeFeiSitesHttpAdapter({
      upstreamOrigin: UPSTREAM,
      fetchImpl: snapshotThenUnlock.fetchImpl,
    });

    const snap = await readAdapter.getCalendarSnapshot("cal0000001");
    expect(snap?.calendarCode).toBe("cal0000001");
    const body3 = await readAdapter.unlockDoorBody("cal0000001", 1, "body000001");
    expect(body3).toEqual({ message: "Warm holiday cocoa awaits!" });

    const checkReqs = snapshotThenUnlock.requests.filter(
      (r) => r.pathname === "/_p/door-body/rec/body000001/check",
    );
    expect(checkReqs).toHaveLength(1);
    expect(checkReqs[0]?.origin).toBe(UPSTREAM);
    expect(checkReqs[0]?.referer).toBe(`${UPSTREAM}/`);
    expect(checkReqs[0]?.cookie).toContain("gf_vid=sess_get_1");
  });

  it("parses optional door-body.media (object or JSON string) in unlockDoorBody while keeping plain-text backward-compatible", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.pathname === "/_p/door-body/rec/bodyvoice1/check") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              msg: "Merry Christmas from Santa!",
              media: {
                type: "audio",
                kind: "voice",
                url: "/_a/ai-voice-001.mp3",
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.pathname === "/_p/door-body/rec/bodysong01/check") {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              msg: "Your custom winter song!",
              media: JSON.stringify({
                type: "audio",
                kind: "song",
                url: "https://customadventcalendar.app/_a/ai-song-001.mp3",
                cover_url: "https://img.customadventcalendar.app/covers/song-001.png",
              }),
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    };

    const adapter = new GeFeiSitesHttpAdapter({
      upstreamOrigin: UPSTREAM,
      fetchImpl: mockFetch,
    });

    const voiceBody = await adapter.unlockDoorBody("cal0000001", 1, "bodyvoice1");
    expect(voiceBody).toEqual({
      message: "Merry Christmas from Santa!",
      media: {
        type: "audio",
        kind: "voice",
        url: "/_a/ai-voice-001.mp3",
      },
    });

    const songBody = await adapter.unlockDoorBody("cal0000001", 2, "bodysong01");
    expect(songBody).toEqual({
      message: "Your custom winter song!",
      media: JSON.stringify({
        type: "audio",
        kind: "song",
        url: "https://customadventcalendar.app/_a/ai-song-001.mp3",
        cover_url: "https://img.customadventcalendar.app/covers/song-001.png",
      }),
    });
  });
});
