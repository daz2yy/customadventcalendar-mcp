import { CalendarService, RequestContext } from "../domain/calendarService.js";
import { parseRawCalendarCode } from "../domain/calendarCode.js";
import { DomainError } from "../types.js";
import { jsonResponse } from "./headers.js";

export interface RestRouteResult {
  response: Response;
  errorCode?: string;
  rateLimited?: boolean;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new DomainError("INVALID_INPUT", "Request body must be valid JSON.", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DomainError("INVALID_INPUT", "Request body must be a JSON object.", 400);
  }
  return parsed as Record<string, unknown>;
}

function errorToResponse(err: unknown): RestRouteResult {
  if (err instanceof DomainError) {
    const extraHeaders: Record<string, string> = {};
    if (err.code === "RATE_LIMITED" && typeof err.details?.retryAfterSeconds === "number") {
      extraHeaders["Retry-After"] = String(err.details.retryAfterSeconds);
    }
    return {
      response: jsonResponse(
        {
          error: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
        err.httpStatus,
        { cors: true, extraHeaders },
      ),
      errorCode: err.code,
      rateLimited: err.code === "RATE_LIMITED",
    };
  }

  return {
    response: jsonResponse(
      {
        error: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
      },
      500,
      { cors: true },
    ),
    errorCode: "INTERNAL_ERROR",
  };
}

export async function handleRestRequest(
  request: Request,
  url: URL,
  service: CalendarService,
  ctx: RequestContext,
): Promise<RestRouteResult | null> {
  const { pathname } = url;
  const method = request.method.toUpperCase();

  try {
    // POST /v1/calendars — create_calendar (NOTE: GET /v1/calendars is deliberately absent for zero-enumeration!)
    if (pathname === "/v1/calendars") {
      if (method === "POST") {
        const body = await readJsonBody(request);
        const result = await service.createCalendar(
          {
            mode: body.mode,
            recipientName: body.recipientName,
            creatorName: body.creatorName,
            theme: body.theme,
            seasonYear: body.seasonYear,
            doors: body.doors,
          },
          ctx,
        );
        return {
          response: jsonResponse(result, result.fallbackRequired ? 200 : 201, { cors: true }),
        };
      }
      return {
        response: jsonResponse(
          {
            error: "METHOD_NOT_ALLOWED",
            message: "Calendar listing and search are disabled for privacy. Use POST /v1/calendars to create or GET /v1/calendars/{code} with an exact Calendar Code.",
          },
          405,
          { cors: true, extraHeaders: { Allow: "POST, OPTIONS" } },
        ),
        errorCode: "METHOD_NOT_ALLOWED",
      };
    }

    // GET /v1/calendars/{code} — get_calendar_status
    const calMatch = /^\/v1\/calendars\/([^/]+)$/.exec(pathname);
    if (calMatch?.[1] && method === "GET") {
      const rawCode = decodeURIComponent(calMatch[1]);
      const parsed = parseRawCalendarCode(rawCode);
      const result = await service.getCalendarStatus(
        {
          calendarCode: parsed.code,
          timezone: url.searchParams.get("timezone") ?? undefined,
        },
        ctx,
      );
      return { response: jsonResponse(result, 200, { cors: true }) };
    }

    // POST /v1/calendars/{code}/doors — seal_gift_door
    const sealMatch = /^\/v1\/calendars\/([^/]+)\/doors$/.exec(pathname);
    if (sealMatch?.[1] && method === "POST") {
      const rawCode = decodeURIComponent(sealMatch[1]);
      const parsed = parseRawCalendarCode(rawCode);
      const body = await readJsonBody(request);
      const result = await service.sealGiftDoor(
        {
          calendarCode: parsed.code,
          day: body.day,
          message: body.message,
          senderName: body.senderName,
          anonymous: body.anonymous,
          sticker: body.sticker,
          label: body.label,
        },
        ctx,
      );
      return {
        response: jsonResponse(result, result.fallbackRequired ? 200 : 201, { cors: true }),
      };
    }

    // GET /v1/calendars/{code}/doors/{day} — open_gift_door
    const openMatch = /^\/v1\/calendars\/([^/]+)\/doors\/([^/]+)$/.exec(pathname);
    if (openMatch?.[1] && openMatch?.[2] && method === "GET") {
      const rawCode = decodeURIComponent(openMatch[1]);
      const parsed = parseRawCalendarCode(rawCode);
      const rawDay = decodeURIComponent(openMatch[2]);
      const result = await service.openGiftDoor(
        {
          calendarCode: parsed.code,
          day: rawDay,
          timezone: url.searchParams.get("timezone") ?? undefined,
        },
        ctx,
      );
      return { response: jsonResponse(result, 200, { cors: true }) };
    }

    // POST /v1/calendars/{code}/share-pack — prepare_social_share
    const shareMatch = /^\/v1\/calendars\/([^/]+)\/share-pack$/.exec(pathname);
    if (shareMatch?.[1] && method === "POST") {
      const rawCode = decodeURIComponent(shareMatch[1]);
      const parsed = parseRawCalendarCode(rawCode);
      const body = await readJsonBody(request);
      const result = await service.prepareSocialShare(
        {
          calendarCode: parsed.code,
          platform: body.platform,
          intent: body.intent,
          day: body.day,
          language: body.language,
          includeUnlockedQuote: body.includeUnlockedQuote,
          timezone: body.timezone,
        },
        ctx,
      );
      return { response: jsonResponse(result, 200, { cors: true }) };
    }

    return null;
  } catch (err) {
    return errorToResponse(err);
  }
}
