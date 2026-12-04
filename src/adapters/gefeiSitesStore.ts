import { normalizeStoredSticker, normalizeStoredTheme } from "../domain/moderation.js";
import { resolveSeasonYear } from "../domain/unlockGate.js";
import {
  CalendarMode,
  CalendarSnapshot,
  CalendarStoreAdapter,
  DEFAULT_SEASON_YEAR,
  DomainError,
  RawDoorMedia,
  StoreCreateCalendarInput,
  StoreCreateCalendarResult,
  StoreSealDoorInput,
  StoreSealDoorResult,
  StoredDoorMeta,
  TurnstileBlockedError,
  UnlockedDoorBody,
} from "../types.js";

export function idToScore(id: string): number {
  return Number.parseInt(String(id), 36);
}

export function scoreToId(score: number | string): string {
  return Math.round(Number(score)).toString(36).padStart(10, "0");
}

function generateIdempotencyKey(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[(bytes[i] ?? 0) % alphabet.length];
  }
  return out;
}

class EphemeralCookieJar {
  private readonly cookies = new Map<string, string>();

  capture(headers: Headers): void {
    const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
    const setCookies: string[] =
      typeof anyHeaders.getSetCookie === "function"
        ? anyHeaders.getSetCookie()
        : headers.get("set-cookie")
          ? [headers.get("set-cookie") as string]
          : [];

    for (const raw of setCookies) {
      const firstPart = raw.split(";")[0]?.trim();
      if (!firstPart) continue;
      const eqIdx = firstPart.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = firstPart.slice(0, eqIdx).trim();
      const value = firstPart.slice(eqIdx + 1).trim();
      if (name) {
        this.cookies.set(name, value);
      }
    }
  }

  toHeader(): string | undefined {
    if (this.cookies.size === 0) {
      return undefined;
    }
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

interface GfsBoardEntry {
  score: number;
}

interface GfsBoardResponse {
  entries?: GfsBoardEntry[];
}

interface GfsRecResponse<T = Record<string, unknown>> {
  id?: string;
  created_at?: number;
  owner_key?: string;
  data?: T;
  ok?: boolean;
  error?: string;
  message?: string;
}

interface GeFeiSitesAdapterOptions {
  upstreamOrigin: string;
  fetchImpl?: typeof fetch;
  defaultSeasonYear?: number;
}

function isTurnstileError(status: number, body: Record<string, unknown>): boolean {
  const errCode = String(body.error ?? "").toLowerCase();
  const errMsg = String(body.message ?? "").toLowerCase();
  const combined = `${errCode} ${errMsg}`;
  if (/turnstile|captcha|human|challenge/.test(combined)) {
    return true;
  }
  return status === 403 && errCode === "forbidden_bot";
}

export class GeFeiSitesHttpAdapter implements CalendarStoreAdapter {
  private readonly upstreamOrigin: string;
  private readonly fetchFn: typeof fetch;
  private readonly defaultSeasonYear: number;
  private readonly readSessionJar = new EphemeralCookieJar();

  constructor(options: GeFeiSitesAdapterOptions) {
    this.upstreamOrigin = options.upstreamOrigin.replace(/\/+$/, "");
    this.fetchFn = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.defaultSeasonYear = options.defaultSeasonYear ?? DEFAULT_SEASON_YEAR;
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
    jar?: EphemeralCookieJar,
    retried = false,
  ): Promise<{ status: number; ok: boolean; data: T }> {
    const activeJar = jar ?? new EphemeralCookieJar();
    const headers: Record<string, string> = {
      accept: "application/json",
      "user-agent": "customadventcalendar-mcp/1.0",
      origin: this.upstreamOrigin,
      referer: `${this.upstreamOrigin}/`,
    };
    if (body) {
      headers["content-type"] = "application/json";
    }
    const cookieHeader = activeJar.toHeader();
    if (cookieHeader) {
      headers.cookie = cookieHeader;
    }

    let response: Response;
    try {
      response = await this.fetchFn(`${this.upstreamOrigin}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new DomainError(
        "UPSTREAM_ERROR",
        "Unable to reach the Custom Advent Calendar store right now. Please try again shortly.",
        502,
      );
    }

    activeJar.capture(response.headers);

    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = { error: response.status === 503 ? "busy" : "bad_response" };
    }

    if (!response.ok) {
      if (parsed.error === "no_session" && !retried) {
        return this.requestJson<T>(method, path, body, activeJar, true);
      }
      if (isTurnstileError(response.status, parsed)) {
        throw new TurnstileBlockedError(
          String(parsed.message ?? "Human verification is required on the web app."),
          String(parsed.error ?? "turnstile_required"),
        );
      }
    }

    return {
      status: response.status,
      ok: response.ok,
      data: parsed as T,
    };
  }

  async getCalendarSnapshot(calendarCode: string): Promise<CalendarSnapshot | null> {
    const calRes = await this.requestJson<GfsRecResponse<Record<string, unknown>>>(
      "GET",
      `/_p/calendar/rec/${encodeURIComponent(calendarCode)}`,
      undefined,
      this.readSessionJar,
    );

    if (calRes.status === 404 || !calRes.ok || !calRes.data.data) {
      return null;
    }

    const calData = calRes.data.data;
    const mode: CalendarMode = calData.mode === "solo" ? "solo" : "friends";
    const recipientName = String(calData.host ?? "Friend");
    const creatorName =
      typeof calData.maker === "string" && calData.maker.trim() ? calData.maker.trim() : undefined;
    const theme = normalizeStoredTheme(calData.theme);
    const locale = typeof calData.locale === "string" && calData.locale ? calData.locale : "en";
    const createdAt =
      typeof calRes.data.created_at === "number" ? calRes.data.created_at : undefined;
    const seasonYear = resolveSeasonYear(
      calData.season_year,
      createdAt,
      this.defaultSeasonYear,
    );

    const [goldInfo, doorsByDay] = await Promise.all([
      this.fetchGoldInfo(calendarCode),
      mode === "solo"
        ? this.fetchSoloDoors(calendarCode, creatorName)
        : this.fetchFriendsDoors(calendarCode),
    ]);

    return {
      calendarCode,
      isDemo: false,
      mode,
      recipientName,
      creatorName,
      theme,
      locale,
      seasonYear,
      createdAt,
      isGolden: goldInfo.isGolden,
      goldenFrom: goldInfo.goldenFrom,
      doorsByDay,
    };
  }

  private async fetchGoldInfo(
    calendarCode: string,
  ): Promise<{ isGolden: boolean; goldenFrom?: string }> {
    try {
      const boardRes = await this.requestJson<GfsBoardResponse>(
        "GET",
        `/_p/calendar/board?scope=${encodeURIComponent(`k:${calendarCode}-gold`)}&limit=3&me=0`,
      );
      const first = boardRes.ok ? boardRes.data.entries?.[0] : undefined;
      if (!first) {
        return { isGolden: false };
      }
      const goldId = scoreToId(first.score);
      const goldRes = await this.requestJson<GfsRecResponse<{ cid?: string; from?: string }>>(
        "GET",
        `/_p/cal-gold/rec/${encodeURIComponent(goldId)}`,
      );
      if (goldRes.ok && goldRes.data.data?.cid === calendarCode) {
        return {
          isGolden: true,
          goldenFrom: goldRes.data.data.from || undefined,
        };
      }
    } catch {
      // Gold badge lookup is non-fatal
    }
    return { isGolden: false };
  }

  private async fetchFriendsDoors(
    calendarCode: string,
  ): Promise<Record<number, StoredDoorMeta[]>> {
    const scopes = [`rec:${calendarCode}`, `k:${calendarCode}-2`, `k:${calendarCode}-3`];
    const boards = await Promise.all(
      scopes.map((scope) =>
        this.requestJson<GfsBoardResponse>(
          "GET",
          `/_p/calendar/board?scope=${encodeURIComponent(scope)}&limit=100&me=0`,
        ).catch(() => ({ status: 500, ok: false, data: { entries: [] } })),
      ),
    );

    const tagIds = new Set<string>();
    for (const board of boards) {
      for (const entry of board.data.entries ?? []) {
        if (entry && entry.score !== undefined && entry.score !== null) {
          tagIds.add(scoreToId(entry.score));
        }
      }
    }

    const doorsByDay: Record<number, StoredDoorMeta[]> = {};
    if (tagIds.size === 0) {
      return doorsByDay;
    }

    const tagRecords = await Promise.all(
      Array.from(tagIds).map((tagId) =>
        this.requestJson<
          GfsRecResponse<{
            cid?: string;
            day?: number;
            sender?: string;
            anon?: boolean;
            sticker?: string;
            body_id?: string;
            wrap?: string;
            prompt_tag?: string;
          }>
        >("GET", `/_p/door-tag/rec/${encodeURIComponent(tagId)}`)
          .then((res) => ({ tagId, res }))
          .catch(() => null),
      ),
    );

    for (const item of tagRecords) {
      if (!item || !item.res.ok || !item.res.data.data) continue;
      const d = item.res.data.data;
      if (d.cid !== calendarCode) continue;
      const day = Number(d.day);
      if (!Number.isInteger(day) || day < 1 || day > 24) continue;
      if (typeof d.body_id !== "string" || !d.body_id) continue;

      const anonymous = Boolean(d.anon);
      const sender = anonymous ? "Secret Snowman" : String(d.sender || "Friend");
      const meta: StoredDoorMeta = {
        day,
        bodyId: d.body_id,
        sender,
        anonymous,
        sticker: normalizeStoredSticker(d.sticker),
        label: typeof d.prompt_tag === "string" && d.prompt_tag.trim() ? d.prompt_tag.trim() : undefined,
        wrap: typeof d.wrap === "string" ? d.wrap : undefined,
        tagId: item.tagId,
      };
      const list = doorsByDay[day] ?? [];
      list.push(meta);
      doorsByDay[day] = list;
    }

    return doorsByDay;
  }

  private async fetchSoloDoors(
    calendarCode: string,
    creatorName?: string,
  ): Promise<Record<number, StoredDoorMeta[]>> {
    const scopes = Array.from({ length: 10 }, (_, idx) => `k:${calendarCode}-m${idx}`);
    const boards = await Promise.all(
      scopes.map((scope) =>
        this.requestJson<GfsBoardResponse>(
          "GET",
          `/_p/cal-map/board?scope=${encodeURIComponent(scope)}&limit=1&me=0`,
        ).catch(() => ({ status: 500, ok: false, data: { entries: [] } })),
      ),
    );

    const mapIds: string[] = [];
    for (const board of boards) {
      const first = board.data.entries?.[0];
      if (first && first.score !== undefined && first.score !== null) {
        mapIds.push(scoreToId(first.score));
      }
    }

    const doorsByDay: Record<number, StoredDoorMeta[]> = {};
    if (mapIds.length === 0) {
      return doorsByDay;
    }

    const mapRecs = await Promise.all(
      mapIds.map((mapId) =>
        this.requestJson<GfsRecResponse<{ doors_json?: string }>>(
          "GET",
          `/_p/cal-map/rec/${encodeURIComponent(mapId)}`,
        ).catch(() => null),
      ),
    );

    let latestRec: GfsRecResponse<{ doors_json?: string }> | null = null;
    for (const item of mapRecs) {
      if (!item || !item.ok || !item.data.data?.doors_json) continue;
      if (!latestRec || (item.data.created_at ?? 0) >= (latestRec.created_at ?? 0)) {
        latestRec = item.data;
      }
    }

    if (!latestRec?.data?.doors_json) {
      return doorsByDay;
    }

    try {
      const parsed = JSON.parse(latestRec.data.doors_json) as {
        v?: number;
        d?: Record<string, [string, string?, string?]>;
      };
      const rawDoors = parsed.d ?? {};
      for (const [dayKey, tuple] of Object.entries(rawDoors)) {
        const day = Number.parseInt(dayKey, 10);
        if (!Number.isInteger(day) || day < 1 || day > 24) continue;
        if (!Array.isArray(tuple) || typeof tuple[0] !== "string" || !tuple[0]) continue;
        doorsByDay[day] = [
          {
            day,
            bodyId: tuple[0],
            sender: creatorName || "Creator",
            anonymous: false,
            sticker: normalizeStoredSticker(tuple[1]),
            label: typeof tuple[2] === "string" && tuple[2].trim() ? tuple[2].trim() : undefined,
          },
        ];
      }
    } catch {
      // Ignore malformed doors_json gracefully
    }

    return doorsByDay;
  }

  async unlockDoorBody(
    calendarCode: string,
    day: number,
    bodyId: string,
  ): Promise<UnlockedDoorBody | null> {
    const res = await this.requestJson<
      GfsRecResponse<{ msg?: unknown; media?: unknown; media_json?: unknown }>
    >(
      "POST",
      `/_p/door-body/rec/${encodeURIComponent(bodyId)}/check`,
      {
        field: "pw",
        value: `door-${calendarCode}-${day}`,
      },
      this.readSessionJar,
    );

    if (!res.ok || !res.data.ok || !res.data.data) {
      return null;
    }

    const record = res.data.data;
    const hasMsg = typeof record.msg === "string";
    const rawMedia = record.media !== undefined ? record.media : record.media_json;
    const hasMedia = rawMedia !== undefined && rawMedia !== null && rawMedia !== "";

    if (!hasMsg && !hasMedia) {
      return null;
    }

    return {
      message: hasMsg ? (record.msg as string) : "",
      ...(hasMedia ? { media: rawMedia as RawDoorMedia | string } : {}),
    };
  }

  async createCalendar(input: StoreCreateCalendarInput): Promise<StoreCreateCalendarResult> {
    const jar = new EphemeralCookieJar();
    const calPayload: Record<string, unknown> = {
      host: input.recipientName,
      theme: input.theme,
      mode: input.mode,
      tz: 0,
      locale: input.locale || "en",
    };
    if (input.mode === "solo" && input.creatorName) {
      calPayload.maker = input.creatorName;
    }

    const createRes = await this.requestJson<GfsRecResponse>(
      "POST",
      "/_p/calendar/rec",
      {
        data: calPayload,
        secret: null,
        owner_key: true,
        k: generateIdempotencyKey(),
      },
      jar,
    );

    if (!createRes.ok || !createRes.data.id) {
      throw new DomainError(
        "UPSTREAM_ERROR",
        "Failed to create Calendar on upstream store.",
        502,
      );
    }

    const calendarCode = createRes.data.id;
    let ownerKey = typeof createRes.data.owner_key === "string" ? createRes.data.owner_key : "";

    if (!ownerKey) {
      const keyRes = await this.requestJson<{ owner_key?: string }>(
        "POST",
        `/_p/calendar/rec/${encodeURIComponent(calendarCode)}/owner_key`,
        {},
        jar,
      );
      if (keyRes.ok && typeof keyRes.data.owner_key === "string") {
        ownerKey = keyRes.data.owner_key;
      }
    }

    let sealedDoorsCount = 0;

    if (input.mode === "solo" && input.doors && input.doors.length > 0) {
      const compact: Record<string, [string, string, string]> = {};

      for (const door of input.doors) {
        const bodyRes = await this.requestJson<GfsRecResponse>(
          "POST",
          "/_p/door-body/rec",
          {
            data: { msg: door.message },
            secret: { pw: `door-${calendarCode}-${door.day}` },
            k: generateIdempotencyKey(),
          },
          jar,
        );

        if (!bodyRes.ok || !bodyRes.data.id) {
          throw new DomainError(
            "UPSTREAM_ERROR",
            `Failed to seal Gift Door #${door.day} on upstream store.`,
            502,
          );
        }

        compact[String(door.day)] = [
          bodyRes.data.id,
          door.sticker,
          (door.label ?? "").slice(0, 18),
        ];
        sealedDoorsCount += 1;
      }

      const doorsJson = JSON.stringify({ v: Date.now(), d: compact });
      if (doorsJson.length > 1980) {
        throw new DomainError(
          "CONTENT_MODERATION_FAILED",
          "Combined envelope labels exceed storage capacity (1980 chars). Please shorten a few labels.",
          400,
        );
      }

      const mapRes = await this.requestJson<GfsRecResponse>(
        "POST",
        "/_p/cal-map/rec",
        {
          data: { doors_json: doorsJson },
          secret: null,
          k: generateIdempotencyKey(),
        },
        jar,
      );

      if (!mapRes.ok || !mapRes.data.id) {
        throw new DomainError(
          "UPSTREAM_ERROR",
          "Failed to persist solo Calendar door map on upstream store.",
          502,
        );
      }

      const scoreRes = await this.requestJson<GfsRecResponse>(
        "POST",
        "/_p/cal-map/score",
        {
          scope: `k:${calendarCode}-m0`,
          score: idToScore(mapRes.data.id),
          k: generateIdempotencyKey(),
        },
        jar,
      );

      if (!scoreRes.ok) {
        throw new DomainError(
          "UPSTREAM_ERROR",
          "Failed to publish solo Calendar door map score on upstream store.",
          502,
        );
      }
    }

    return {
      calendarCode,
      ownerKey,
      sealedDoorsCount,
    };
  }

  async sealFriendsDoor(input: StoreSealDoorInput): Promise<StoreSealDoorResult> {
    const jar = new EphemeralCookieJar();

    const bodyRes = await this.requestJson<GfsRecResponse>(
      "POST",
      "/_p/door-body/rec",
      {
        data: { msg: input.message },
        secret: { pw: `door-${input.calendarCode}-${input.day}` },
        k: generateIdempotencyKey(),
      },
      jar,
    );

    if (!bodyRes.ok || !bodyRes.data.id) {
      throw new DomainError(
        "UPSTREAM_ERROR",
        "Failed to store sealed Gift Door body on upstream store.",
        502,
      );
    }

    const bodyId = bodyRes.data.id;
    const tagPayload: Record<string, unknown> = {
      cid: input.calendarCode,
      day: input.day,
      sender: input.sender,
      anon: input.anonymous,
      sticker: input.sticker,
      body_id: bodyId,
    };
    if (input.label) {
      tagPayload.prompt_tag = input.label;
    }

    const tagRes = await this.requestJson<GfsRecResponse>(
      "POST",
      "/_p/door-tag/rec",
      {
        data: tagPayload,
        secret: null,
        k: generateIdempotencyKey(),
      },
      jar,
    );

    if (!tagRes.ok || !tagRes.data.id) {
      throw new DomainError(
        "UPSTREAM_ERROR",
        "Failed to store Gift Door metadata tag on upstream store.",
        502,
      );
    }

    const tagId = tagRes.data.id;
    const scopes = [
      `rec:${input.calendarCode}`,
      `k:${input.calendarCode}-2`,
      `k:${input.calendarCode}-3`,
    ];

    let linked = false;
    for (const scope of scopes) {
      const scoreRes = await this.requestJson<GfsRecResponse>(
        "POST",
        "/_p/calendar/score",
        {
          scope,
          score: idToScore(tagId),
          k: generateIdempotencyKey(),
        },
        jar,
      );
      if (scoreRes.ok) {
        linked = true;
        break;
      }
    }

    if (!linked) {
      throw new DomainError(
        "UPSTREAM_ERROR",
        "Failed to attach sealed Gift Door to Calendar board.",
        502,
      );
    }

    return { tagId, bodyId };
  }
}
