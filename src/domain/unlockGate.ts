import { DomainError } from "../types.js";

const RAW_OFFSET_RE = /^[+-]\d/;
const FORGED_OFFSET_RE = /^(?:UTC|GMT|Etc\/GMT)[+-]/i;
const VALID_IANA_SHAPE_RE = /^(?:UTC|Etc\/UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,2})$/;

export interface LocalDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

export interface UnlockGateEvaluation {
  day: number;
  seasonYear: number;
  timezone: string;
  unlocked: boolean;
  unlocksAtIso: string;
  countdownText: string;
}

/**
 * Validates an IANA timezone string, rejecting forged numeric offsets
 * (e.g. "+14:00", "UTC+14", "GMT+12", "Etc/GMT-14") and unknown zones.
 * Defaults to "UTC" when omitted.
 */
export function validateTimezone(input?: unknown): string {
  if (input === undefined || input === null || input === "") {
    return "UTC";
  }
  if (typeof input !== "string") {
    throw new DomainError(
      "INVALID_TIMEZONE",
      "Timezone must be a valid IANA timezone string (e.g., 'UTC', 'America/New_York', 'Asia/Tokyo').",
      400,
    );
  }

  const tz = input.trim();
  if (
    !tz ||
    tz.length > 64 ||
    RAW_OFFSET_RE.test(tz) ||
    FORGED_OFFSET_RE.test(tz) ||
    !VALID_IANA_SHAPE_RE.test(tz)
  ) {
    throw new DomainError(
      "INVALID_TIMEZONE",
      `Invalid or unsupported timezone '${tz}'. Provide a valid IANA timezone (e.g., 'UTC', 'America/Los_Angeles', 'Asia/Tokyo'); numeric offsets are not accepted.`,
      400,
    );
  }

  try {
    const dtf = new Intl.DateTimeFormat("en-US", { timeZone: tz });
    const resolved = dtf.resolvedOptions().timeZone;
    if (!resolved) {
      throw new Error("unresolved");
    }
    return tz === "Etc/UTC" ? "UTC" : tz;
  } catch {
    throw new DomainError(
      "INVALID_TIMEZONE",
      `Unknown IANA timezone '${tz}'. Provide a valid IANA timezone such as 'UTC', 'Europe/London', or 'Asia/Tokyo'.`,
      400,
    );
  }
}

export function getLocalDateParts(date: Date, timezone: string): LocalDateParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (
      part.type === "year" ||
      part.type === "month" ||
      part.type === "day" ||
      part.type === "hour" ||
      part.type === "minute" ||
      part.type === "second"
    ) {
      map[part.type] = Number.parseInt(part.value, 10);
    }
  }

  return {
    year: map.year ?? date.getUTCFullYear(),
    month: map.month ?? date.getUTCMonth() + 1,
    day: map.day ?? date.getUTCDate(),
    hour: (map.hour ?? 0) === 24 ? 0 : (map.hour ?? 0),
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

/**
 * Computes the exact UTC instant corresponding to local midnight
 * (`year-month-day 00:00:00`) in the specified IANA timezone.
 */
export function localMidnightToUtc(
  year: number,
  month: number,
  day: number,
  timezone: string,
): Date {
  const targetAsUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  if (timezone === "UTC") {
    return new Date(targetAsUtcMs);
  }

  let guessMs = targetAsUtcMs;
  for (let i = 0; i < 3; i++) {
    const observed = getLocalDateParts(new Date(guessMs), timezone);
    const observedAsUtcMs = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
      0,
    );
    const diffMs = targetAsUtcMs - observedAsUtcMs;
    if (diffMs === 0) {
      break;
    }
    guessMs += diffMs;
  }

  return new Date(guessMs);
}

export function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) {
    return "Unlocked";
  }
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  if (totalMinutes < 1) {
    return "Unlocks in <1m";
  }
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `Unlocks in ${days}d ${hours}h` : `Unlocks in ${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `Unlocks in ${hours}h ${minutes}m` : `Unlocks in ${hours}h`;
  }
  return `Unlocks in ${minutes}m`;
}

/**
 * Authoritative server-side Unlock Gate (ADR-0005).
 * Enforces Dec 1–24 progressive unlocking for a Calendar's dynamic `seasonYear`
 * in a validated IANA timezone (default UTC).
 */
export function evaluateUnlockGate(
  dayNum: number,
  seasonYear: number,
  nowUtc: Date,
  timezoneInput?: string,
): UnlockGateEvaluation {
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 24) {
    throw new DomainError(
      "INVALID_DAY",
      "Gift Door day must be an integer between 1 and 24.",
      400,
    );
  }

  const timezone = validateTimezone(timezoneInput);
  const localNow = getLocalDateParts(nowUtc, timezone);
  const unlocksAt = localMidnightToUtc(seasonYear, 12, dayNum, timezone);

  let unlocked = false;
  if (localNow.year > seasonYear) {
    unlocked = true;
  } else if (localNow.year < seasonYear) {
    unlocked = false;
  } else if (localNow.month === 12 && localNow.day >= dayNum) {
    unlocked = true;
  }

  const remainingMs = unlocked ? 0 : Math.max(0, unlocksAt.getTime() - nowUtc.getTime());

  return {
    day: dayNum,
    seasonYear,
    timezone,
    unlocked,
    unlocksAtIso: unlocksAt.toISOString(),
    countdownText: unlocked ? "Unlocked" : formatCountdown(remainingMs),
  };
}

export function resolveSeasonYear(
  explicitYear: unknown,
  createdAtMs?: number,
  fallbackYear = 2026,
): number {
  if (typeof explicitYear === "number" && Number.isInteger(explicitYear) && explicitYear >= 2020 && explicitYear <= 2100) {
    return explicitYear;
  }
  if (typeof explicitYear === "string" && /^\d{4}$/.test(explicitYear.trim())) {
    const parsed = Number.parseInt(explicitYear.trim(), 10);
    if (parsed >= 2020 && parsed <= 2100) {
      return parsed;
    }
  }
  if (typeof createdAtMs === "number" && Number.isFinite(createdAtMs) && createdAtMs > 0) {
    const year = new Date(createdAtMs).getUTCFullYear();
    if (year >= 2020 && year <= 2100) {
      return year;
    }
  }
  return fallbackYear;
}
