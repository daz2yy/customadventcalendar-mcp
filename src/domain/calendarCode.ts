import { DEMO_CALENDAR_CODE, DomainError } from "../types.js";

const REAL_CODE_RE = /^[a-z0-9]{10}$/;
const DEMO_CODE_RE = /^DEMO2-XMAS6$/i;

export interface ParsedCalendarCode {
  code: string;
  isDemo: boolean;
}

/**
 * Extracts and strictly validates an exact 10-character Calendar Code or the
 * built-in read-only Demo Calendar code (`DEMO2-XMAS6`).
 *
 * Accepts either a raw Calendar Code or a full main-site / share-shortlink URL:
 * - `abcdefghij`
 * - `DEMO2-XMAS6`
 * - `https://customadventcalendar.app/?c=abcdefghij`
 * - `https://mcp.customadventcalendar.app/s/abcdefghij`
 */
export function parseCalendarCode(input: unknown): ParsedCalendarCode {
  if (typeof input !== "string") {
    throw new DomainError(
      "INVALID_CALENDAR_CODE",
      "Please provide a valid 10-character Calendar Code, a Calendar link, or DEMO2-XMAS6.",
      400,
    );
  }

  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 512) {
    throw new DomainError(
      "INVALID_CALENDAR_CODE",
      "Please provide a valid 10-character Calendar Code, a Calendar link, or DEMO2-XMAS6.",
      400,
    );
  }

  let candidate = trimmed;

  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new DomainError(
        "INVALID_CALENDAR_CODE",
        "The provided Calendar URL is malformed. Please pass a valid Calendar Code or link.",
        400,
      );
    }

    const queryCode = url.searchParams.get("c");
    if (queryCode) {
      candidate = queryCode.trim();
    } else {
      const shortlinkMatch = /^\/(?:s|og)\/([^/]+?)(?:\.(?:svg|png))?$/i.exec(url.pathname);
      if (shortlinkMatch?.[1]) {
        try {
          candidate = decodeURIComponent(shortlinkMatch[1]).trim();
        } catch {
          candidate = shortlinkMatch[1].trim();
        }
      } else {
        throw new DomainError(
          "INVALID_CALENDAR_CODE",
          "Could not extract a Calendar Code from the provided URL. Expected ?c=<code> or /s/<code>.",
          400,
        );
      }
    }
  }

  if (DEMO_CODE_RE.test(candidate)) {
    return { code: DEMO_CALENDAR_CODE, isDemo: true };
  }

  const normalized = candidate.toLowerCase();
  if (REAL_CODE_RE.test(normalized)) {
    return { code: normalized, isDemo: false };
  }

  throw new DomainError(
    "INVALID_CALENDAR_CODE",
    "Calendar Code must be an exact 10-character alphanumeric code (or DEMO2-XMAS6 for the read-only Demo Calendar).",
    400,
  );
}

/**
 * Strict path-parameter variant used by REST /s/{code}, /og/{code}, /v1/calendars/{code}.
 * Does not accept full URLs — only raw exact codes.
 */
export function parseRawCalendarCode(raw: string): ParsedCalendarCode {
  const trimmed = raw.trim();
  if (DEMO_CODE_RE.test(trimmed)) {
    return { code: DEMO_CALENDAR_CODE, isDemo: true };
  }
  const normalized = trimmed.toLowerCase();
  if (REAL_CODE_RE.test(normalized)) {
    return { code: normalized, isDemo: false };
  }
  throw new DomainError(
    "INVALID_CALENDAR_CODE",
    "Calendar Code must be an exact 10-character alphanumeric code (or DEMO2-XMAS6).",
    400,
  );
}

export function isDemoCalendarCode(code: string): boolean {
  return DEMO_CODE_RE.test(code.trim());
}
