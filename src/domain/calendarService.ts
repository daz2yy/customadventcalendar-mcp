import { hashClientKey } from "../adapters/rateLimiter.js";
import {
  AppConfig,
  CalendarMode,
  CalendarSnapshot,
  CalendarStoreAdapter,
  CalendarTheme,
  Clock,
  DEFAULT_MAIN_SITE_ORIGIN,
  DEFAULT_PUBLIC_ORIGIN,
  DEFAULT_SEASON_YEAR,
  DomainError,
  RateLimiterAdapter,
  SanitizedDoorMedia,
  ShareIntent,
  SocialPlatform,
  StickerId,
  StoreCreateDoorInput,
  StoredDoorMeta,
  SupportedLanguage,
  TurnstileBlockedError,
  UnlockedDoorBody,
} from "../types.js";
import { parseCalendarCode, parseRawCalendarCode } from "./calendarCode.js";
import { getDemoCalendarSnapshot, getDemoDoorBody } from "./demoCalendar.js";
import { sanitizeDoorMedia } from "./doorMedia.js";
import {
  validateAndSanitizeLabel,
  validateAndSanitizeMessage,
  validateAndSanitizeName,
  validateAndSanitizeOptionalName,
  validateDayNumber,
  validateMode,
  validateSticker,
  validateTheme,
} from "./moderation.js";
import {
  SharePack,
  buildSharePack,
  validateLanguage,
  validateShareIntent,
  validateSocialPlatform,
} from "./socialShare.js";
import {
  evaluateUnlockGate,
  getLocalDateParts,
  validateTimezone,
} from "./unlockGate.js";

export const CREATE_CALENDAR_LIMIT_PER_HOUR = 5;
export const CREATE_CALENDAR_WINDOW_SECONDS = 3600;
export const SEAL_DOOR_LIMIT_PER_CALENDAR = 3;
export const SEAL_DOOR_WINDOW_SECONDS = 30 * 24 * 3600;

export interface RequestContext {
  clientIp: string;
  sourceChannel: "mcp" | "rest";
  publicOrigin?: string;
}

export interface DoorSummary {
  day: number;
  status: "empty" | "sealed_locked" | "sealed_unlocked";
  giftCount: number;
  stickers: StickerId[];
  labels: string[];
  senders: string[];
  unlocked: boolean;
  unlocksAtIso: string;
  countdownText: string;
}

export interface CalendarStatusResult {
  calendarCode: string;
  isDemo: boolean;
  mode: CalendarMode;
  recipientName: string;
  creatorName?: string;
  theme: CalendarTheme;
  seasonYear: number;
  timezone: string;
  isGolden: boolean;
  goldenFrom?: string;
  goldenUpgradeHint: string;
  wrappedCount: number;
  unlockedCount: number;
  totalDoors: 24;
  doors: DoorSummary[];
  webUrl: string;
  shareUrl: string;
  ogImageUrl: string;
}

export interface UnlockedGiftItem {
  sender: string;
  anonymous: boolean;
  sticker: StickerId;
  label?: string;
  message: string;
  media?: SanitizedDoorMedia;
}

export interface UnlockedDoorResult {
  day: number;
  unlocksAtIso: string;
  empty: boolean;
  gifts: UnlockedGiftItem[];
}

export interface WebReturnHooks {
  webUrl: string;
  shareUrl: string;
  storyPngHint: string;
  keepsakePngHint: string;
  fillOneBackHint: string;
  icsReminderHint: string;
  mediaPlaybackHint?: string;
}

export interface OpenGiftDoorResult {
  calendarCode: string;
  isDemo: boolean;
  mode: CalendarMode;
  recipientName: string;
  theme: CalendarTheme;
  seasonYear: number;
  timezone: string;
  requestedDay: number | "today" | "all_unlocked";
  resolvedDay?: number;
  unlocked: boolean;
  seasonStatus?: "active" | "not_started" | "completed";
  unlocksAtIso?: string;
  countdownText?: string;
  message?: string;
  doorSummary?: DoorSummary;
  doors: UnlockedDoorResult[];
  webHooks: WebReturnHooks;
}

export interface CreateCalendarSuccessResult {
  status: "created";
  fallbackRequired: false;
  calendarCode: string;
  mode: CalendarMode;
  recipientName: string;
  creatorName?: string;
  theme: CalendarTheme;
  seasonYear: number;
  sealedDoorsCount: number;
  shareUrl: string;
  directWebUrl: string;
  ogImageUrl: string;
  ownerClaimUrl: string;
  ownerKeyWarning: string;
}

export interface TurnstileFallbackResult {
  status: "turnstile_fallback";
  fallbackRequired: true;
  reason: "human_verification_required";
  message: string;
  prefilledWebUrl: string;
}

export type CreateCalendarResult = CreateCalendarSuccessResult | TurnstileFallbackResult;

export interface SealGiftDoorSuccessResult {
  status: "sealed";
  fallbackRequired: false;
  calendarCode: string;
  day: number;
  autoSelectedDay: boolean;
  sender: string;
  anonymous: boolean;
  sticker: StickerId;
  label?: string;
  wrappedCount: number;
  totalDoors: 24;
  shareUrl: string;
  directWebUrl: string;
  fillOneBackUrl: string;
}

export type SealGiftDoorResult = SealGiftDoorSuccessResult | TurnstileFallbackResult;

export interface PublicCardSummary {
  calendarCode: string;
  isDemo: boolean;
  mode: CalendarMode;
  recipientName: string;
  creatorName?: string;
  theme: CalendarTheme;
  seasonYear: number;
  isGolden: boolean;
  wrappedCount: number;
  wrappedDays: number[];
}

export class CalendarService {
  private readonly store: CalendarStoreAdapter;
  private readonly clock: Clock;
  private readonly rateLimiter: RateLimiterAdapter;
  private readonly config: AppConfig;

  constructor(deps: {
    store: CalendarStoreAdapter;
    clock: Clock;
    rateLimiter: RateLimiterAdapter;
    config?: Partial<AppConfig>;
  }) {
    this.store = deps.store;
    this.clock = deps.clock;
    this.rateLimiter = deps.rateLimiter;
    this.config = {
      mainSiteOrigin: (deps.config?.mainSiteOrigin ?? DEFAULT_MAIN_SITE_ORIGIN).replace(/\/+$/, ""),
      publicOrigin: (deps.config?.publicOrigin ?? DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, ""),
      defaultSeasonYear: deps.config?.defaultSeasonYear ?? DEFAULT_SEASON_YEAR,
    };
  }

  private getPublicOrigin(ctx?: RequestContext): string {
    return (ctx?.publicOrigin ?? this.config.publicOrigin).replace(/\/+$/, "");
  }

  private buildMainSiteUrl(
    calendarCode: string,
    utmSource: string,
    utmMedium: string,
    day?: number,
  ): string {
    const url = new URL(`${this.config.mainSiteOrigin}/`);
    url.searchParams.set("c", calendarCode);
    url.searchParams.set("utm_source", utmSource);
    url.searchParams.set("utm_medium", utmMedium);
    if (day !== undefined) {
      url.searchParams.set("day", String(day));
    }
    return url.toString();
  }

  private buildWebHooks(
    calendarCode: string,
    sourceChannel: "mcp" | "rest",
    publicOrigin: string,
    day?: number,
    hasUnlockedMedia = false,
  ): WebReturnHooks {
    const utmSource = sourceChannel === "mcp" ? "mcp" : "api";
    const webUrl = this.buildMainSiteUrl(calendarCode, utmSource, "open_door", day);
    const shareUrl = `${publicOrigin}/s/${encodeURIComponent(calendarCode)}${day ? `?day=${day}` : ""}`;
    return {
      webUrl,
      shareUrl,
      storyPngHint: `Export a 1080×1920 vertical Story PNG of your 24-door Calendar on the web app: ${webUrl}`,
      keepsakePngHint: `Export a 1080×1080 square Keepsake PNG card of this unwrapped Gift Door on the web app: ${webUrl}`,
      fillOneBackHint: `Start your own 24-door Calendar in 10 seconds or attach a Fill One Back gift link on the web app: ${webUrl}`,
      icsReminderHint: `Download a recurring Dec 1–24 .ics reminder or add daily unwrap alerts to Google Calendar on the web app: ${webUrl}`,
      ...(hasUnlockedMedia
        ? {
            mediaPlaybackHint: `Listen to or view this unlocked Gift Door's AI media gift (voice blessing, custom song, illustration, or animated card) directly on the web app: ${webUrl}`,
          }
        : {}),
    };
  }

  private async loadSnapshot(
    code: string,
    isDemo: boolean,
  ): Promise<CalendarSnapshot> {
    if (isDemo) {
      return getDemoCalendarSnapshot(this.config.defaultSeasonYear);
    }
    const snapshot = await this.store.getCalendarSnapshot(code);
    if (!snapshot) {
      throw new DomainError(
        "CALENDAR_NOT_FOUND",
        "No Calendar was found for that exact Calendar Code. Please verify the 10-character code and try again.",
        404,
      );
    }
    return snapshot;
  }

  private async fetchUnlockedBody(
    snapshot: CalendarSnapshot,
    day: number,
    bodyId: string,
  ): Promise<UnlockedDoorBody> {
    if (snapshot.isDemo) {
      return { message: getDemoDoorBody(bodyId) ?? "(Sealed note unavailable)" };
    }
    const body = await this.store.unlockDoorBody(snapshot.calendarCode, day, bodyId);
    return body ?? { message: "(Sealed note unavailable)" };
  }

  private async buildUnlockedGiftItem(
    snapshot: CalendarSnapshot,
    day: number,
    entry: StoredDoorMeta,
    ctx: RequestContext,
  ): Promise<UnlockedGiftItem> {
    const body = await this.fetchUnlockedBody(snapshot, day, entry.bodyId);
    const utmSource = ctx.sourceChannel === "mcp" ? "mcp" : "api";
    const webPlaybackUrl = this.buildMainSiteUrl(snapshot.calendarCode, utmSource, "open_door", day);
    const media = sanitizeDoorMedia(body.media, {
      mainSiteOrigin: this.config.mainSiteOrigin,
      publicOrigin: this.getPublicOrigin(ctx),
      webPlaybackUrl,
    });

    const item: UnlockedGiftItem = {
      sender: entry.anonymous ? "Secret Snowman" : entry.sender,
      anonymous: entry.anonymous,
      sticker: entry.sticker,
      label: entry.label,
      message: body.message,
    };
    if (media) {
      item.media = media;
    }
    return item;
  }

  private buildDoorSummary(
    snapshot: CalendarSnapshot,
    day: number,
    nowUtc: Date,
    timezone: string,
  ): DoorSummary {
    const gate = evaluateUnlockGate(day, snapshot.seasonYear, nowUtc, timezone);
    const entries = snapshot.doorsByDay[day] ?? [];
    const status: DoorSummary["status"] =
      entries.length === 0
        ? "empty"
        : gate.unlocked
          ? "sealed_unlocked"
          : "sealed_locked";

    return {
      day,
      status,
      giftCount: entries.length,
      stickers: entries.map((e) => e.sticker),
      labels: entries.map((e) => e.label).filter((l): l is string => Boolean(l)),
      senders: entries.map((e) => (e.anonymous ? "Secret Snowman" : e.sender)),
      unlocked: gate.unlocked,
      unlocksAtIso: gate.unlocksAtIso,
      countdownText: gate.countdownText,
    };
  }

  private countWrappedDays(snapshot: CalendarSnapshot): number {
    let count = 0;
    for (let day = 1; day <= 24; day++) {
      if ((snapshot.doorsByDay[day]?.length ?? 0) > 0) {
        count += 1;
      }
    }
    return count;
  }

  async getPublicCardSummary(rawCode: string): Promise<PublicCardSummary> {
    const parsed = parseRawCalendarCode(rawCode);
    const snapshot = await this.loadSnapshot(parsed.code, parsed.isDemo);
    const wrappedDays: number[] = [];
    for (let day = 1; day <= 24; day++) {
      if ((snapshot.doorsByDay[day]?.length ?? 0) > 0) {
        wrappedDays.push(day);
      }
    }
    return {
      calendarCode: snapshot.calendarCode,
      isDemo: snapshot.isDemo,
      mode: snapshot.mode,
      recipientName: snapshot.recipientName,
      creatorName: snapshot.creatorName,
      theme: snapshot.theme,
      seasonYear: snapshot.seasonYear,
      isGolden: snapshot.isGolden,
      wrappedCount: wrappedDays.length,
      wrappedDays,
    };
  }

  async getCalendarStatus(
    input: { calendarCode: unknown; timezone?: unknown },
    ctx: RequestContext,
  ): Promise<CalendarStatusResult> {
    const parsed = parseCalendarCode(input.calendarCode);
    const timezone = validateTimezone(input.timezone);
    const snapshot = await this.loadSnapshot(parsed.code, parsed.isDemo);
    const nowUtc = this.clock.now();

    const doors: DoorSummary[] = [];
    let wrappedCount = 0;
    let unlockedCount = 0;

    for (let day = 1; day <= 24; day++) {
      const summary = this.buildDoorSummary(snapshot, day, nowUtc, timezone);
      doors.push(summary);
      if (summary.giftCount > 0) {
        wrappedCount += 1;
      }
      if (summary.unlocked) {
        unlockedCount += 1;
      }
    }

    const publicOrigin = this.getPublicOrigin(ctx);
    const utmSource = ctx.sourceChannel === "mcp" ? "mcp" : "api";
    const webUrl = this.buildMainSiteUrl(snapshot.calendarCode, utmSource, "calendar_status");
    const shareUrl = `${publicOrigin}/s/${encodeURIComponent(snapshot.calendarCode)}`;
    const ogImageUrl = `${publicOrigin}/og/${encodeURIComponent(snapshot.calendarCode)}`;

    return {
      calendarCode: snapshot.calendarCode,
      isDemo: snapshot.isDemo,
      mode: snapshot.mode,
      recipientName: snapshot.recipientName,
      creatorName: snapshot.creatorName,
      theme: snapshot.theme,
      seasonYear: snapshot.seasonYear,
      timezone,
      isGolden: snapshot.isGolden,
      goldenFrom: snapshot.goldenFrom,
      goldenUpgradeHint: snapshot.isGolden
        ? "Golden Upgrade is active on this Calendar—all 24 Gift Doors shine in Gold Foil on the web app."
        : `Want to upgrade all 24 Gift Doors to Gold Foil? Visit the web app directly to activate a Golden Upgrade: ${webUrl}`,
      wrappedCount,
      unlockedCount,
      totalDoors: 24,
      doors,
      webUrl,
      shareUrl,
      ogImageUrl,
    };
  }

  async openGiftDoor(
    input: { calendarCode: unknown; day: unknown; timezone?: unknown },
    ctx: RequestContext,
  ): Promise<OpenGiftDoorResult> {
    const parsed = parseCalendarCode(input.calendarCode);
    const timezone = validateTimezone(input.timezone);
    const snapshot = await this.loadSnapshot(parsed.code, parsed.isDemo);
    const nowUtc = this.clock.now();
    const publicOrigin = this.getPublicOrigin(ctx);

    const rawDay = input.day;
    const isToday = typeof rawDay === "string" && rawDay.trim().toLowerCase() === "today";
    const isAllUnlocked =
      typeof rawDay === "string" && rawDay.trim().toLowerCase() === "all_unlocked";

    if (isAllUnlocked) {
      const unlockedDoors: UnlockedDoorResult[] = [];
      for (let day = 1; day <= 24; day++) {
        const gate = evaluateUnlockGate(day, snapshot.seasonYear, nowUtc, timezone);
        if (!gate.unlocked) {
          continue; // STRICT ANTI-SPOILER: never fetch locked door bodies
        }
        const entries = snapshot.doorsByDay[day] ?? [];
        const gifts: UnlockedGiftItem[] = [];
        for (const entry of entries) {
          gifts.push(await this.buildUnlockedGiftItem(snapshot, day, entry, ctx));
        }
        unlockedDoors.push({
          day,
          unlocksAtIso: gate.unlocksAtIso,
          empty: gifts.length === 0,
          gifts,
        });
      }

      if (unlockedDoors.length === 0) {
        const day1Gate = evaluateUnlockGate(1, snapshot.seasonYear, nowUtc, timezone);
        return {
          calendarCode: snapshot.calendarCode,
          isDemo: snapshot.isDemo,
          mode: snapshot.mode,
          recipientName: snapshot.recipientName,
          theme: snapshot.theme,
          seasonYear: snapshot.seasonYear,
          timezone,
          requestedDay: "all_unlocked",
          unlocked: false,
          seasonStatus: "not_started",
          unlocksAtIso: day1Gate.unlocksAtIso,
          countdownText: day1Gate.countdownText,
          message: `No Gift Doors are unlocked yet for the ${snapshot.seasonYear} season. Gift Door #1 unlocks on Dec 1 (${day1Gate.countdownText}).`,
          doors: [],
          webHooks: this.buildWebHooks(snapshot.calendarCode, ctx.sourceChannel, publicOrigin),
        };
      }

      const hasUnlockedMedia = unlockedDoors.some((d) => d.gifts.some((g) => Boolean(g.media)));

      return {
        calendarCode: snapshot.calendarCode,
        isDemo: snapshot.isDemo,
        mode: snapshot.mode,
        recipientName: snapshot.recipientName,
        theme: snapshot.theme,
        seasonYear: snapshot.seasonYear,
        timezone,
        requestedDay: "all_unlocked",
        unlocked: true,
        seasonStatus: unlockedDoors.length === 24 ? "completed" : "active",
        doors: unlockedDoors,
        webHooks: this.buildWebHooks(
          snapshot.calendarCode,
          ctx.sourceChannel,
          publicOrigin,
          undefined,
          hasUnlockedMedia,
        ),
      };
    }

    if (isToday) {
      const localNow = getLocalDateParts(nowUtc, timezone);
      if (
        localNow.year < snapshot.seasonYear ||
        (localNow.year === snapshot.seasonYear && localNow.month < 12)
      ) {
        const day1Gate = evaluateUnlockGate(1, snapshot.seasonYear, nowUtc, timezone);
        return {
          calendarCode: snapshot.calendarCode,
          isDemo: snapshot.isDemo,
          mode: snapshot.mode,
          recipientName: snapshot.recipientName,
          theme: snapshot.theme,
          seasonYear: snapshot.seasonYear,
          timezone,
          requestedDay: "today",
          unlocked: false,
          seasonStatus: "not_started",
          unlocksAtIso: day1Gate.unlocksAtIso,
          countdownText: day1Gate.countdownText,
          doorSummary: this.buildDoorSummary(snapshot, 1, nowUtc, timezone),
          message: `December ${snapshot.seasonYear} has not started yet in ${timezone}. Gift Door #1 ${day1Gate.countdownText.toLowerCase()}.`,
          doors: [],
          webHooks: this.buildWebHooks(snapshot.calendarCode, ctx.sourceChannel, publicOrigin, 1),
        };
      }

      if (
        localNow.year > snapshot.seasonYear ||
        (localNow.year === snapshot.seasonYear && localNow.month === 12 && localNow.day > 24)
      ) {
        return {
          calendarCode: snapshot.calendarCode,
          isDemo: snapshot.isDemo,
          mode: snapshot.mode,
          recipientName: snapshot.recipientName,
          theme: snapshot.theme,
          seasonYear: snapshot.seasonYear,
          timezone,
          requestedDay: "today",
          unlocked: true,
          seasonStatus: "completed",
          message: `December 1–24, ${snapshot.seasonYear} has concluded—all 24 Gift Doors are unlocked! Request day="all_unlocked" or a specific day number (1–24) to read any Gift Door.`,
          doors: [],
          webHooks: this.buildWebHooks(snapshot.calendarCode, ctx.sourceChannel, publicOrigin),
        };
      }

      // Active December 1–24 day in user's timezone
      const todayDay = localNow.day;
      return this.openSingleDay(snapshot, todayDay, "today", nowUtc, timezone, ctx);
    }

    const dayNum = validateDayNumber(rawDay, "day");
    return this.openSingleDay(snapshot, dayNum, dayNum, nowUtc, timezone, ctx);
  }

  private async openSingleDay(
    snapshot: CalendarSnapshot,
    dayNum: number,
    requestedDay: number | "today",
    nowUtc: Date,
    timezone: string,
    ctx: RequestContext,
  ): Promise<OpenGiftDoorResult> {
    const publicOrigin = this.getPublicOrigin(ctx);
    const gate = evaluateUnlockGate(dayNum, snapshot.seasonYear, nowUtc, timezone);
    const doorSummary = this.buildDoorSummary(snapshot, dayNum, nowUtc, timezone);

    if (!gate.unlocked) {
      // STRICT ANTI-SPOILER INVARIANT (ADR-0005): NEVER fetch door-body when locked!
      return {
        calendarCode: snapshot.calendarCode,
        isDemo: snapshot.isDemo,
        mode: snapshot.mode,
        recipientName: snapshot.recipientName,
        theme: snapshot.theme,
        seasonYear: snapshot.seasonYear,
        timezone,
        requestedDay,
        resolvedDay: dayNum,
        unlocked: false,
        seasonStatus: "active",
        unlocksAtIso: gate.unlocksAtIso,
        countdownText: gate.countdownText,
        doorSummary,
        message: `Gift Door #${dayNum} is still sealed by the server Unlock Gate (${gate.countdownText} in ${timezone}). No peeking ahead!`,
        doors: [],
        webHooks: this.buildWebHooks(snapshot.calendarCode, ctx.sourceChannel, publicOrigin, dayNum),
      };
    }

    const entries = snapshot.doorsByDay[dayNum] ?? [];
    const gifts: UnlockedGiftItem[] = [];
    for (const entry of entries) {
      gifts.push(await this.buildUnlockedGiftItem(snapshot, dayNum, entry, ctx));
    }

    const hasUnlockedMedia = gifts.some((g) => Boolean(g.media));

    return {
      calendarCode: snapshot.calendarCode,
      isDemo: snapshot.isDemo,
      mode: snapshot.mode,
      recipientName: snapshot.recipientName,
      theme: snapshot.theme,
      seasonYear: snapshot.seasonYear,
      timezone,
      requestedDay,
      resolvedDay: dayNum,
      unlocked: true,
      seasonStatus: "active",
      unlocksAtIso: gate.unlocksAtIso,
      countdownText: "Unlocked",
      doorSummary,
      message:
        gifts.length === 0
          ? `Gift Door #${dayNum} is unlocked, and it is currently empty.`
          : undefined,
      doors: [
        {
          day: dayNum,
          unlocksAtIso: gate.unlocksAtIso,
          empty: gifts.length === 0,
          gifts,
        },
      ],
      webHooks: this.buildWebHooks(
        snapshot.calendarCode,
        ctx.sourceChannel,
        publicOrigin,
        dayNum,
        hasUnlockedMedia,
      ),
    };
  }

  async createCalendar(
    input: {
      mode: unknown;
      recipientName: unknown;
      creatorName?: unknown;
      theme?: unknown;
      seasonYear?: unknown;
      doors?: unknown;
    },
    ctx: RequestContext,
  ): Promise<CreateCalendarResult> {
    const mode = validateMode(input.mode);
    const recipientName = validateAndSanitizeName(input.recipientName, "recipientName");
    const creatorName = validateAndSanitizeOptionalName(input.creatorName, "creatorName");
    const theme = validateTheme(input.theme, "alpine-village");

    let seasonYear = this.config.defaultSeasonYear;
    if (input.seasonYear !== undefined && input.seasonYear !== null) {
      if (
        typeof input.seasonYear !== "number" ||
        !Number.isInteger(input.seasonYear) ||
        input.seasonYear < 2024 ||
        input.seasonYear > 2100
      ) {
        throw new DomainError(
          "INVALID_INPUT",
          "seasonYear must be a valid four-digit integer year (e.g. 2026).",
          400,
        );
      }
      seasonYear = input.seasonYear;
    }

    let validatedDoors: StoreCreateDoorInput[] | undefined;
    if (input.doors !== undefined && input.doors !== null) {
      if (mode !== "solo") {
        throw new DomainError(
          "INVALID_INPUT",
          "Batch sealing `doors` on creation is only supported in `solo` (Make For Someone) mode. Use `seal_gift_door` for `friends` Calendars.",
          400,
        );
      }
      if (!Array.isArray(input.doors)) {
        throw new DomainError("INVALID_INPUT", "doors must be an array of up to 24 Gift Door entries.", 400);
      }
      if (input.doors.length > 24) {
        throw new DomainError("INVALID_INPUT", "A Calendar can contain at most 24 Gift Doors.", 400);
      }

      const seenDays = new Set<number>();
      validatedDoors = [];
      for (const rawDoor of input.doors) {
        if (!rawDoor || typeof rawDoor !== "object") {
          throw new DomainError("INVALID_INPUT", "Each door entry must be an object with day and message.", 400);
        }
        const doorObj = rawDoor as Record<string, unknown>;
        const day = validateDayNumber(doorObj.day, "doors[].day");
        if (seenDays.has(day)) {
          throw new DomainError("INVALID_INPUT", `Duplicate Gift Door day ${day} in doors batch.`, 400);
        }
        seenDays.add(day);
        const message = validateAndSanitizeMessage(doorObj.message);
        const sticker = validateSticker(doorObj.sticker, "gift");
        const label = validateAndSanitizeLabel(doorObj.label);
        validatedDoors.push({ day, message, sticker, label });
      }
      validatedDoors.sort((a, b) => a.day - b.day);

      // Pre-check solo cal-map serialized payload limit (<= 1980 chars) before writing anything
      const estimatedCompact: Record<string, [string, string, string]> = {};
      for (const d of validatedDoors) {
        estimatedCompact[String(d.day)] = ["0000000000", d.sticker, d.label ?? ""];
      }
      const estimatedLen = JSON.stringify({ v: 1700000000000, d: estimatedCompact }).length;
      if (estimatedLen > 1980) {
        throw new DomainError(
          "CONTENT_MODERATION_FAILED",
          "Combined envelope labels exceed solo Calendar map capacity (1980 chars). Please shorten a few labels.",
          400,
        );
      }
    }

    // Enforce per-IP hourly creation rate limit (5 Calendars / hour)
    const ipHash = await hashClientKey(ctx.clientIp);
    const rate = await this.rateLimiter.consume(
      `create:${ipHash}`,
      CREATE_CALENDAR_LIMIT_PER_HOUR,
      CREATE_CALENDAR_WINDOW_SECONDS,
    );
    if (!rate.allowed) {
      throw new DomainError(
        "RATE_LIMITED",
        `Rate limit exceeded: you can create up to ${CREATE_CALENDAR_LIMIT_PER_HOUR} Calendars per hour. Please retry after ${rate.retryAfterSeconds}s.`,
        429,
        {
          limit: rate.limit,
          remaining: rate.remaining,
          resetAtIso: rate.resetAtIso,
          retryAfterSeconds: rate.retryAfterSeconds,
        },
      );
    }

    try {
      const created = await this.store.createCalendar({
        mode,
        recipientName,
        creatorName,
        theme,
        locale: "en",
        seasonYear,
        doors: validatedDoors,
      });

      const publicOrigin = this.getPublicOrigin(ctx);
      const utmSource = ctx.sourceChannel === "mcp" ? "mcp" : "api";
      const directWebUrl = this.buildMainSiteUrl(
        created.calendarCode,
        utmSource,
        "create_calendar",
      );
      const shareUrl = `${publicOrigin}/s/${encodeURIComponent(created.calendarCode)}`;
      const ogImageUrl = `${publicOrigin}/og/${encodeURIComponent(created.calendarCode)}`;
      const ownerClaimUrl = `${this.config.mainSiteOrigin}/?c=${encodeURIComponent(created.calendarCode)}#owner=${encodeURIComponent(created.ownerKey)}`;

      return {
        status: "created",
        fallbackRequired: false,
        calendarCode: created.calendarCode,
        mode,
        recipientName,
        creatorName,
        theme,
        seasonYear,
        sealedDoorsCount: created.sealedDoorsCount,
        shareUrl,
        directWebUrl,
        ogImageUrl,
        ownerClaimUrl,
        ownerKeyWarning:
          "Save this one-time Owner Key claim link privately! Opening it in your browser claims Creator ownership so you can manage or delete the Calendar. It will not be shown again.",
      };
    } catch (err) {
      if (err instanceof TurnstileBlockedError) {
        const fallbackUrl = new URL(`${this.config.mainSiteOrigin}/`);
        fallbackUrl.searchParams.set("mode", mode);
        fallbackUrl.searchParams.set("host", recipientName);
        fallbackUrl.searchParams.set("theme", theme);
        if (creatorName) {
          fallbackUrl.searchParams.set("maker", creatorName);
        }
        fallbackUrl.searchParams.set("utm_source", ctx.sourceChannel === "mcp" ? "mcp" : "api");
        fallbackUrl.searchParams.set("utm_medium", "turnstile_fallback");

        return {
          status: "turnstile_fallback",
          fallbackRequired: true,
          reason: "human_verification_required",
          message:
            "Custom Advent Calendar currently requires quick browser human verification to create a new Calendar. Open the prefilled web link below to finish creating in 1 click!",
          prefilledWebUrl: fallbackUrl.toString(),
        };
      }
      throw err;
    }
  }

  async sealGiftDoor(
    input: {
      calendarCode: unknown;
      day?: unknown;
      message: unknown;
      senderName?: unknown;
      anonymous?: unknown;
      sticker?: unknown;
      label?: unknown;
    },
    ctx: RequestContext,
  ): Promise<SealGiftDoorResult> {
    const parsed = parseCalendarCode(input.calendarCode);
    if (parsed.isDemo) {
      throw new DomainError(
        "DEMO_READ_ONLY",
        "The built-in Demo Calendar (DEMO2-XMAS6) is read-only. Create your own Friends Fill Calendar with `create_calendar` to seal Gift Doors!",
        403,
      );
    }

    const anonymous = Boolean(input.anonymous);
    const message = validateAndSanitizeMessage(input.message);
    const sender = anonymous
      ? "Secret Snowman"
      : validateAndSanitizeName(input.senderName, "senderName");
    const sticker = validateSticker(input.sticker, "snowflake");
    const label = validateAndSanitizeLabel(input.label);

    const snapshot = await this.loadSnapshot(parsed.code, false);
    if (snapshot.mode !== "friends") {
      throw new DomainError(
        "MODE_NOT_WRITABLE",
        "Contributors can only seal Gift Doors on `friends` (Friends Fill) Calendars. This Calendar is in `solo` (Make For Someone) mode.",
        400,
      );
    }

    let targetDay: number;
    let autoSelectedDay = false;

    if (input.day === undefined || input.day === null || input.day === "") {
      let firstEmpty: number | null = null;
      for (let d = 1; d <= 24; d++) {
        if ((snapshot.doorsByDay[d]?.length ?? 0) === 0) {
          firstEmpty = d;
          break;
        }
      }
      if (firstEmpty === null) {
        throw new DomainError(
          "NO_EMPTY_DOORS",
          "All 24 Gift Doors on this Calendar already have at least one sealed gift. Specify an explicit day (1–24) if you want to add another note to a day.",
          409,
        );
      }
      targetDay = firstEmpty;
      autoSelectedDay = true;
    } else {
      targetDay = validateDayNumber(input.day, "day");
    }

    // Enforce per-IP per-Calendar Contributor cap (3 Gift Doors / Calendar)
    const ipHash = await hashClientKey(ctx.clientIp);
    const rate = await this.rateLimiter.consume(
      `seal:${ipHash}:${snapshot.calendarCode}`,
      SEAL_DOOR_LIMIT_PER_CALENDAR,
      SEAL_DOOR_WINDOW_SECONDS,
    );
    if (!rate.allowed) {
      throw new DomainError(
        "RATE_LIMITED",
        `Rate limit exceeded: each Contributor can seal up to ${SEAL_DOOR_LIMIT_PER_CALENDAR} Gift Doors per Calendar so everyone gets a turn.`,
        429,
        {
          limit: rate.limit,
          remaining: rate.remaining,
          resetAtIso: rate.resetAtIso,
          retryAfterSeconds: rate.retryAfterSeconds,
        },
      );
    }

    try {
      await this.store.sealFriendsDoor({
        calendarCode: snapshot.calendarCode,
        day: targetDay,
        message,
        sender,
        anonymous,
        sticker,
        label,
      });

      const wasEmpty = (snapshot.doorsByDay[targetDay]?.length ?? 0) === 0;
      const wrappedCount = this.countWrappedDays(snapshot) + (wasEmpty ? 1 : 0);
      const publicOrigin = this.getPublicOrigin(ctx);
      const utmSource = ctx.sourceChannel === "mcp" ? "mcp" : "api";
      const directWebUrl = this.buildMainSiteUrl(
        snapshot.calendarCode,
        utmSource,
        "seal_door",
        targetDay,
      );
      const shareUrl = `${publicOrigin}/s/${encodeURIComponent(snapshot.calendarCode)}`;
      const fillOneBackUrl = `${this.config.mainSiteOrigin}/?utm_source=${utmSource}&utm_medium=fill_one_back`;

      return {
        status: "sealed",
        fallbackRequired: false,
        calendarCode: snapshot.calendarCode,
        day: targetDay,
        autoSelectedDay,
        sender,
        anonymous,
        sticker,
        label,
        wrappedCount,
        totalDoors: 24,
        shareUrl,
        directWebUrl,
        fillOneBackUrl,
      };
    } catch (err) {
      if (err instanceof TurnstileBlockedError) {
        const fallbackUrl = new URL(`${this.config.mainSiteOrigin}/`);
        fallbackUrl.searchParams.set("c", snapshot.calendarCode);
        fallbackUrl.searchParams.set("day", String(targetDay));
        fallbackUrl.searchParams.set("utm_source", ctx.sourceChannel === "mcp" ? "mcp" : "api");
        fallbackUrl.searchParams.set("utm_medium", "turnstile_fallback");

        return {
          status: "turnstile_fallback",
          fallbackRequired: true,
          reason: "human_verification_required",
          message:
            "Custom Advent Calendar currently requires quick browser human verification to seal a Gift Door. Open the prefilled link below to seal your note directly on the web app!",
          prefilledWebUrl: fallbackUrl.toString(),
        };
      }
      throw err;
    }
  }

  async prepareSocialShare(
    input: {
      calendarCode: unknown;
      platform: unknown;
      intent: unknown;
      day?: unknown;
      language?: unknown;
      includeUnlockedQuote?: unknown;
      timezone?: unknown;
    },
    ctx: RequestContext,
  ): Promise<SharePack> {
    const parsed = parseCalendarCode(input.calendarCode);
    const platform: SocialPlatform = validateSocialPlatform(input.platform);
    const intent: ShareIntent = validateShareIntent(input.intent);
    const language: SupportedLanguage = validateLanguage(input.language);
    const timezone = validateTimezone(input.timezone);
    const includeUnlockedQuote = Boolean(input.includeUnlockedQuote);
    const day =
      input.day !== undefined && input.day !== null && input.day !== ""
        ? validateDayNumber(input.day, "day")
        : undefined;

    const snapshot = await this.loadSnapshot(parsed.code, parsed.isDemo);
    const wrappedCount = this.countWrappedDays(snapshot);

    let unlockedQuote: { day: number; sender: string; message: string } | undefined;

    if (includeUnlockedQuote) {
      if (day === undefined) {
        throw new DomainError(
          "INVALID_INPUT",
          "When includeUnlockedQuote is true, you must specify the unlocked Gift Door `day` (1–24).",
          400,
        );
      }
      const gate = evaluateUnlockGate(day, snapshot.seasonYear, this.clock.now(), timezone);
      if (!gate.unlocked) {
        // STRICT ANTI-SPOILER + PRIVACY INVARIANT: never read or quote locked doors!
        throw new DomainError(
          "DOOR_LOCKED",
          `Cannot quote Gift Door #${day} because it is still locked by the Unlock Gate (${gate.countdownText} in ${timezone}).`,
          403,
          {
            day,
            unlocksAtIso: gate.unlocksAtIso,
            countdownText: gate.countdownText,
          },
        );
      }

      const entries = snapshot.doorsByDay[day] ?? [];
      const first = entries[0];
      if (!first) {
        throw new DomainError(
          "DOOR_EMPTY",
          `Gift Door #${day} is currently empty, so there is no unlocked note to quote.`,
          404,
        );
      }

      const body = await this.fetchUnlockedBody(snapshot, day, first.bodyId);
      unlockedQuote = {
        day,
        sender: first.anonymous ? "Secret Snowman" : first.sender,
        message: body.message,
      };
    }

    return buildSharePack({
      calendarCode: snapshot.calendarCode,
      isDemo: snapshot.isDemo,
      recipientName: snapshot.recipientName,
      creatorName: snapshot.creatorName,
      mode: snapshot.mode,
      wrappedCount,
      isGolden: snapshot.isGolden,
      platform,
      intent,
      language,
      day,
      publicOrigin: this.getPublicOrigin(ctx),
      mainSiteOrigin: this.config.mainSiteOrigin,
      unlockedQuote,
    });
  }
}
