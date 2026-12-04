export const DEMO_CALENDAR_CODE = "DEMO2-XMAS6" as const;
export const DEFAULT_MAIN_SITE_ORIGIN = "https://customadventcalendar.app" as const;
export const DEFAULT_PUBLIC_ORIGIN = "https://mcp.customadventcalendar.app" as const;
export const DEFAULT_SEASON_YEAR = 2026 as const;

export const VALID_THEMES = [
  "alpine-village",
  "nordic-forest",
  "royal-starlight",
] as const;
export type CalendarTheme = (typeof VALID_THEMES)[number];

export interface ThemePalette {
  id: CalendarTheme;
  name: string;
  fullName: string;
  bg: string;
  primary: string;
  accent: string;
  gold: string;
  dark: string;
  text: string;
  muted: string;
}

export const THEME_PALETTES: Record<CalendarTheme, ThemePalette> = {
  "alpine-village": {
    id: "alpine-village",
    name: "Alpine",
    fullName: "Alpine Village",
    bg: "#f6efe4",
    primary: "#b83227",
    accent: "#1b4d3e",
    gold: "#e0a63a",
    dark: "#3a1413",
    text: "#2c1312",
    muted: "#6d4c48",
  },
  "nordic-forest": {
    id: "nordic-forest",
    name: "Nordic",
    fullName: "Nordic Forest",
    bg: "#ebf3f4",
    primary: "#1b4d3e",
    accent: "#235c6b",
    gold: "#d49a35",
    dark: "#11352d",
    text: "#102b24",
    muted: "#42666d",
  },
  "royal-starlight": {
    id: "royal-starlight",
    name: "Starlight",
    fullName: "Royal Starlight",
    bg: "#1c1829",
    primary: "#8c233c",
    accent: "#392b59",
    gold: "#f0cf7b",
    dark: "#120d24",
    text: "#f9f3e8",
    muted: "#c5b9d9",
  },
};

export const VALID_STICKERS = [
  "snowflake",
  "cocoa",
  "lantern",
  "star",
  "letter",
  "wreath",
  "pine",
  "gift",
] as const;
export type StickerId = (typeof VALID_STICKERS)[number];

export const STICKER_LABELS: Record<StickerId, string> = {
  snowflake: "Snowflake",
  cocoa: "Cocoa",
  lantern: "Lantern",
  star: "Star",
  letter: "Letter",
  wreath: "Wreath",
  pine: "Pine",
  gift: "Gift",
};

export const VALID_MODES = ["friends", "solo"] as const;
export type CalendarMode = (typeof VALID_MODES)[number];

export const VALID_MEDIA_TYPES = ["audio", "image", "video"] as const;
export type DoorMediaType = (typeof VALID_MEDIA_TYPES)[number];

export const VALID_MEDIA_KINDS = ["voice", "song", "card", "video"] as const;
export type DoorMediaKind = (typeof VALID_MEDIA_KINDS)[number];

/**
 * Raw optional media payload stored inside a `door-body` record on customadventcalendar.app.
 */
export interface RawDoorMedia {
  type?: unknown;
  kind?: unknown;
  url?: unknown;
  cover_url?: unknown;
}

/**
 * Sanitized media metadata returned ONLY on unlocked Gift Doors after passing
 * the server-side Unlock Gate (ADR-0005).
 */
export interface SanitizedDoorMedia {
  media_type: DoorMediaType;
  media_kind: DoorMediaKind;
  url: string;
  cover_url?: string;
  web_playback_url: string;
}

/**
 * Decrypted door-body record returned by CalendarStoreAdapter.unlockDoorBody.
 * MUST ONLY be fetched after passing the server-side Unlock Gate (ADR-0005).
 */
export interface UnlockedDoorBody {
  message: string;
  media?: RawDoorMedia | string | null;
}

export const SOCIAL_PLATFORMS = [
  "x",
  "whatsapp",
  "telegram",
  "threads",
  "reddit",
  "facebook",
  "instagram",
  "tiktok",
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const SHARE_INTENTS = [
  "invite_friends",
  "gift_recipient",
  "share_opened_gift",
] as const;
export type ShareIntent = (typeof SHARE_INTENTS)[number];

export const SUPPORTED_LANGUAGES = ["en", "es", "pt", "fr", "de", "zh"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export type DomainErrorCode =
  | "INVALID_CALENDAR_CODE"
  | "CALENDAR_NOT_FOUND"
  | "INVALID_TIMEZONE"
  | "INVALID_DAY"
  | "INVALID_INPUT"
  | "CONTENT_MODERATION_FAILED"
  | "DEMO_READ_ONLY"
  | "MODE_NOT_WRITABLE"
  | "NO_EMPTY_DOORS"
  | "DOOR_LOCKED"
  | "DOOR_EMPTY"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly httpStatus: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: DomainErrorCode,
    message: string,
    httpStatus = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export class TurnstileBlockedError extends Error {
  readonly upstreamCode: string;

  constructor(message = "Upstream human verification (Turnstile) is required.", upstreamCode = "turnstile_required") {
    super(message);
    this.name = "TurnstileBlockedError";
    this.upstreamCode = upstreamCode;
  }
}

/**
 * Stored door metadata returned by CalendarStoreAdapter.
 * Strictly NEVER includes sealed message bodies.
 */
export interface StoredDoorMeta {
  day: number;
  bodyId: string;
  sender: string;
  anonymous: boolean;
  sticker: StickerId;
  label?: string;
  wrap?: string;
  tagId?: string;
}

export interface CalendarSnapshot {
  calendarCode: string;
  isDemo: boolean;
  mode: CalendarMode;
  recipientName: string;
  creatorName?: string;
  theme: CalendarTheme;
  locale: string;
  seasonYear: number;
  createdAt?: number;
  isGolden: boolean;
  goldenFrom?: string;
  doorsByDay: Record<number, StoredDoorMeta[]>;
}

export interface StoreCreateDoorInput {
  day: number;
  message: string;
  sticker: StickerId;
  label?: string;
}

export interface StoreCreateCalendarInput {
  mode: CalendarMode;
  recipientName: string;
  creatorName?: string;
  theme: CalendarTheme;
  locale: string;
  seasonYear: number;
  doors?: StoreCreateDoorInput[];
}

export interface StoreCreateCalendarResult {
  calendarCode: string;
  ownerKey: string;
  sealedDoorsCount: number;
}

export interface StoreSealDoorInput {
  calendarCode: string;
  day: number;
  message: string;
  sender: string;
  anonymous: boolean;
  sticker: StickerId;
  label?: string;
}

export interface StoreSealDoorResult {
  tagId: string;
  bodyId: string;
}

export interface Clock {
  now(): Date;
}

export interface CalendarStoreAdapter {
  getCalendarSnapshot(calendarCode: string): Promise<CalendarSnapshot | null>;
  unlockDoorBody(calendarCode: string, day: number, bodyId: string): Promise<UnlockedDoorBody | null>;
  createCalendar(input: StoreCreateCalendarInput): Promise<StoreCreateCalendarResult>;
  sealFriendsDoor(input: StoreSealDoorInput): Promise<StoreSealDoorResult>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAtIso: string;
  retryAfterSeconds: number;
}

export interface RateLimiterAdapter {
  consume(bucket: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

export type NormalizedRoute =
  | "/"
  | "/health"
  | "/mcp"
  | "/openapi.json"
  | "/llms.txt"
  | "/v1/calendars"
  | "/v1/calendars/:code"
  | "/v1/calendars/:code/doors"
  | "/v1/calendars/:code/doors/:day"
  | "/v1/calendars/:code/share-pack"
  | "/s/:code"
  | "/og/:code"
  | "/other";

export type StatusBucket = "2xx" | "3xx" | "4xx" | "5xx";
export type RateLimitBucket = "ok" | "limited";

export interface ZeroPiiTelemetryEvent {
  event: "gateway_request";
  route: NormalizedRoute;
  method: string;
  mcpMethod?: string;
  mcpTool?: string;
  statusBucket: StatusBucket;
  rateLimitBucket: RateLimitBucket;
  errorCode?: string;
  durationMs: number;
}

export interface TelemetrySink {
  emit(record: ZeroPiiTelemetryEvent): void;
}

export interface AppConfig {
  mainSiteOrigin: string;
  publicOrigin: string;
  defaultSeasonYear: number;
}

export interface AppDependencies {
  store: CalendarStoreAdapter;
  clock: Clock;
  rateLimiter: RateLimiterAdapter;
  telemetry?: TelemetrySink;
  config?: Partial<AppConfig>;
}
