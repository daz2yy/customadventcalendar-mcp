import {
  CalendarMode,
  CalendarTheme,
  DomainError,
  StickerId,
  VALID_MODES,
  VALID_STICKERS,
  VALID_THEMES,
} from "../types.js";

/**
 * Matches the live customadventcalendar.app moderation rules exactly.
 */
const BAD_WORDS_RE =
  /\b(fuck|shit|bitch|asshole|cunt|slut|whore|nigger|faggot|retard|puta|mierda|cabron|pendejo|porra|caralho|merde|connard|salope|scheisse|arschloch|fotze)\b/gi;

const URL_RE =
  /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|xyz|top|ru|cn|info|biz|co|me|app|site|online|shop)\b)/i;

export function maskProfanity(text: string): string {
  return text.replace(BAD_WORDS_RE, (match) => `${match.charAt(0)}***`);
}

export function containsUrl(text: string): boolean {
  return URL_RE.test(text);
}

function normalizeText(value: unknown, fieldName: string): string {
  if (typeof value !== "string") {
    throw new DomainError("INVALID_INPUT", `${fieldName} must be a string.`, 400);
  }
  return value.replace(/\r\n/g, "\n").trim();
}

export function validateAndSanitizeName(value: unknown, fieldName: string): string {
  const clean = normalizeText(value, fieldName);
  if (clean.length < 1 || clean.length > 28) {
    throw new DomainError(
      "CONTENT_MODERATION_FAILED",
      `${fieldName} must be between 1 and 28 characters.`,
      400,
    );
  }
  if (containsUrl(clean)) {
    throw new DomainError(
      "CONTENT_MODERATION_FAILED",
      `${fieldName} cannot contain URLs or external links.`,
      400,
    );
  }
  return maskProfanity(clean);
}

export function validateAndSanitizeOptionalName(
  value: unknown,
  fieldName: string,
): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return validateAndSanitizeName(value, fieldName);
}

export function validateAndSanitizeLabel(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const clean = normalizeText(value, "label");
  if (clean.length === 0) {
    return undefined;
  }
  if (clean.length > 18) {
    throw new DomainError(
      "CONTENT_MODERATION_FAILED",
      "Envelope label must be 18 characters or fewer.",
      400,
    );
  }
  if (containsUrl(clean)) {
    throw new DomainError(
      "CONTENT_MODERATION_FAILED",
      "Envelope label cannot contain URLs or external links.",
      400,
    );
  }
  return maskProfanity(clean);
}

export function validateAndSanitizeMessage(value: unknown): string {
  const clean = normalizeText(value, "message");
  if (clean.length < 1 || clean.length > 200) {
    throw new DomainError(
      "CONTENT_MODERATION_FAILED",
      "Gift Door message must be between 1 and 200 characters.",
      400,
    );
  }
  if (containsUrl(clean)) {
    throw new DomainError(
      "CONTENT_MODERATION_FAILED",
      "Gift Door message cannot contain URLs or external links for visitor safety.",
      400,
    );
  }
  return maskProfanity(clean);
}

export function validateMode(value: unknown): CalendarMode {
  if (typeof value === "string" && (VALID_MODES as readonly string[]).includes(value)) {
    return value as CalendarMode;
  }
  throw new DomainError(
    "INVALID_INPUT",
    `mode must be one of: ${VALID_MODES.join(", ")}.`,
    400,
  );
}

export function validateTheme(value: unknown, defaultTheme: CalendarTheme = "alpine-village"): CalendarTheme {
  if (value === undefined || value === null || value === "") {
    return defaultTheme;
  }
  if (typeof value === "string" && (VALID_THEMES as readonly string[]).includes(value)) {
    return value as CalendarTheme;
  }
  throw new DomainError(
    "INVALID_INPUT",
    `theme must be one of: ${VALID_THEMES.join(", ")}.`,
    400,
  );
}

export function validateSticker(value: unknown, defaultSticker: StickerId = "snowflake"): StickerId {
  if (value === undefined || value === null || value === "") {
    return defaultSticker;
  }
  if (typeof value === "string" && (VALID_STICKERS as readonly string[]).includes(value)) {
    return value as StickerId;
  }
  throw new DomainError(
    "INVALID_INPUT",
    `sticker must be one of: ${VALID_STICKERS.join(", ")}.`,
    400,
  );
}

export function validateDayNumber(value: unknown, fieldName = "day"): number {
  const num = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number.parseInt(value.trim(), 10) : value;
  if (typeof num !== "number" || !Number.isInteger(num) || num < 1 || num > 24) {
    throw new DomainError(
      "INVALID_DAY",
      `${fieldName} must be an integer between 1 and 24.`,
      400,
    );
  }
  return num;
}

export function normalizeStoredTheme(value: unknown): CalendarTheme {
  if (typeof value === "string" && (VALID_THEMES as readonly string[]).includes(value)) {
    return value as CalendarTheme;
  }
  return "alpine-village";
}

export function normalizeStoredSticker(value: unknown): StickerId {
  if (typeof value === "string" && (VALID_STICKERS as readonly string[]).includes(value)) {
    return value as StickerId;
  }
  return "gift";
}
