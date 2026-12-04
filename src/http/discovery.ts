import {
  DEMO_CALENDAR_CODE,
  SHARE_INTENTS,
  SOCIAL_PLATFORMS,
  SUPPORTED_LANGUAGES,
  VALID_MEDIA_KINDS,
  VALID_MEDIA_TYPES,
  VALID_MODES,
  VALID_STICKERS,
  VALID_THEMES,
} from "../types.js";
import { applyStandardHeaders, jsonResponse } from "./headers.js";

export function buildOpenApiSpec(publicOrigin: string, mainSiteOrigin: string): Record<string, unknown> {
  const base = publicOrigin.replace(/\/+$/, "");
  const web = mainSiteOrigin.replace(/\/+$/, "");

  return {
    openapi: "3.1.0",
    info: {
      title: "Custom Advent Calendar AI & MCP Gateway API",
      version: "1.0.0",
      description:
        `Lightweight OpenAPI 3.1 REST API and Remote MCP Server (Streamable HTTP at ${base}/mcp) for ${web}/. Strictly enforces the December 1–24 server-side Unlock Gate, exact 10-character Calendar Code access (zero listing/search), and privacy-first zero-OAuth Share Packs. Try the built-in read-only Demo Calendar with code '${DEMO_CALENDAR_CODE}'.`,
      contact: {
        name: "Custom Advent Calendar",
        url: web,
      },
    },
    servers: [{ url: base, description: "Custom Advent Calendar AI & MCP Gateway" }],
    paths: {
      "/v1/calendars/{code}": {
        get: {
          operationId: "get_calendar_status",
          summary: "Get non-spoiler status for a Calendar by exact Calendar Code",
          description:
            `Returns Calendar metadata, Golden Upgrade status, wrapped progress, and per-door Unlock Gate countdowns for an exact 10-character Calendar Code or '${DEMO_CALENDAR_CODE}'. Never returns sealed message bodies or AI media attachments.`,
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
              description: `Exact 10-character Calendar Code or '${DEMO_CALENDAR_CODE}'.`,
            },
            {
              name: "timezone",
              in: "query",
              required: false,
              schema: { type: "string", default: "UTC" },
              description: "Optional IANA timezone (e.g. 'America/New_York', 'Asia/Tokyo'). Defaults to UTC.",
            },
          ],
          responses: {
            "200": {
              description: "Calendar status and 24-door non-spoiler summary",
              content: {
                "application/json": {
                  schema: { type: "object" },
                },
              },
            },
            "400": { description: "Invalid Calendar Code or timezone" },
            "404": { description: "Calendar not found" },
          },
        },
      },
      "/v1/calendars/{code}/doors/{day}": {
        get: {
          operationId: "open_gift_door",
          summary: "Open unlocked Gift Door(s) with strict server-side Unlock Gate",
          description:
            "Unwraps a specific day (1–24), 'today', or 'all_unlocked' after verifying the server-side December 1–24 Unlock Gate in the provided IANA timezone. Future doors return non-spoiler countdown metadata only (never leaking notes or AI media URLs). Unlocked doors include full notes, optional sanitized AI media metadata (media_type, media_kind, site-hosted R2 url, optional cover_url, and web_playback_url), and web return hooks.",
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
              description: `Exact 10-character Calendar Code or '${DEMO_CALENDAR_CODE}'.`,
            },
            {
              name: "day",
              in: "path",
              required: true,
              schema: { type: "string" },
              description: "Integer 1–24, 'today', or 'all_unlocked'.",
            },
            {
              name: "timezone",
              in: "query",
              required: false,
              schema: { type: "string", default: "UTC" },
            },
          ],
          responses: {
            "200": {
              description:
                "Unlocked Gift Door content (with optional sanitized AI media metadata and web_playback_url) or non-spoiler locked countdown metadata plus web return hooks",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      calendarCode: { type: "string" },
                      unlocked: { type: "boolean" },
                      doors: {
                        type: "array",
                        description: "Empty array when locked by the server-side Unlock Gate.",
                        items: {
                          type: "object",
                          properties: {
                            day: { type: "integer", minimum: 1, maximum: 24 },
                            unlocksAtIso: { type: "string", format: "date-time" },
                            empty: { type: "boolean" },
                            gifts: {
                              type: "array",
                              items: {
                                type: "object",
                                required: ["sender", "anonymous", "sticker", "message"],
                                properties: {
                                  sender: { type: "string" },
                                  anonymous: { type: "boolean" },
                                  sticker: { type: "string", enum: [...VALID_STICKERS] },
                                  label: { type: "string" },
                                  message: { type: "string" },
                                  media: {
                                    $ref: "#/components/schemas/SanitizedDoorMedia",
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                      webHooks: {
                        type: "object",
                        properties: {
                          webUrl: { type: "string", format: "uri" },
                          shareUrl: { type: "string", format: "uri" },
                          storyPngHint: { type: "string" },
                          keepsakePngHint: { type: "string" },
                          fillOneBackHint: { type: "string" },
                          icsReminderHint: { type: "string" },
                          mediaPlaybackHint: {
                            type: "string",
                            description: "Present only when unlocked door(s) include valid AI media.",
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            "400": { description: "Invalid code, day, or timezone" },
            "404": { description: "Calendar not found" },
          },
        },
      },
      "/v1/calendars": {
        post: {
          operationId: "create_calendar",
          summary: "Create a new Friends Fill or Make For Someone Calendar",
          description:
            "Creates a 24-day Calendar and returns its Calendar Code, Share Shortlink, direct web link, and one-time Owner Key claim link. In 'solo' mode, accepts an optional batch of up to 24 Gift Doors to seal in one call. Rate-limited to 5 Calendars per IP per hour.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["mode", "recipientName"],
                  properties: {
                    mode: { type: "string", enum: [...VALID_MODES] },
                    recipientName: { type: "string", minLength: 1, maxLength: 28 },
                    creatorName: { type: "string", minLength: 1, maxLength: 28 },
                    theme: { type: "string", enum: [...VALID_THEMES], default: "alpine-village" },
                    seasonYear: { type: "integer", minimum: 2024, maximum: 2100 },
                    doors: {
                      type: "array",
                      maxItems: 24,
                      items: {
                        type: "object",
                        required: ["day", "message"],
                        properties: {
                          day: { type: "integer", minimum: 1, maximum: 24 },
                          message: { type: "string", minLength: 1, maxLength: 200 },
                          sticker: { type: "string", enum: [...VALID_STICKERS] },
                          label: { type: "string", maxLength: 18 },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            "201": { description: "Calendar created (or Turnstile web fallback payload)" },
            "400": { description: "Validation or content moderation failure" },
            "429": { description: "Per-IP hourly creation rate limit exceeded" },
          },
        },
      },
      "/v1/calendars/{code}/doors": {
        post: {
          operationId: "seal_gift_door",
          summary: "Seal a Gift Door on a Friends Fill Calendar",
          description:
            "Seals a holiday note into an explicit day (1–24) or the first empty Gift Door on a Friends Fill Calendar. Rate-limited to 3 Gift Doors per IP per Calendar. Rejects writes to solo Calendars and the read-only Demo Calendar.",
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["message"],
                  properties: {
                    day: { type: "integer", minimum: 1, maximum: 24 },
                    message: { type: "string", minLength: 1, maxLength: 200 },
                    senderName: { type: "string", minLength: 1, maxLength: 28 },
                    anonymous: { type: "boolean", default: false },
                    sticker: { type: "string", enum: [...VALID_STICKERS], default: "snowflake" },
                    label: { type: "string", maxLength: 18 },
                  },
                },
              },
            },
          },
          responses: {
            "201": { description: "Gift Door sealed (or Turnstile web fallback payload)" },
            "400": { description: "Validation failure or non-friends mode" },
            "403": { description: "Demo Calendar is read-only" },
            "404": { description: "Calendar not found" },
            "409": { description: "No empty doors available when day is omitted" },
            "429": { description: "Per-Calendar Contributor rate limit exceeded" },
          },
        },
      },
      "/v1/calendars/{code}/share-pack": {
        post: {
          operationId: "prepare_social_share",
          summary: "Generate a zero-OAuth, privacy-first social Share Pack",
          description:
            "Produces platform-tailored sanitized copy, hashtags, prefilled Share Intent URL (for X, WhatsApp, Telegram, Threads, Reddit, Facebook), Share Shortlink (/s/{code}), and dynamic OG preview card URL (/og/{code}).",
          parameters: [
            {
              name: "code",
              in: "path",
              required: true,
              schema: { type: "string" },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["platform", "intent"],
                  properties: {
                    platform: { type: "string", enum: [...SOCIAL_PLATFORMS] },
                    intent: { type: "string", enum: [...SHARE_INTENTS] },
                    day: { type: "integer", minimum: 1, maximum: 24 },
                    language: { type: "string", enum: [...SUPPORTED_LANGUAGES], default: "en" },
                    includeUnlockedQuote: { type: "boolean", default: false },
                    timezone: { type: "string", default: "UTC" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Generated Share Pack" },
            "400": { description: "Invalid input" },
            "403": { description: "Requested quote door is still locked by Unlock Gate" },
            "404": { description: "Calendar or door not found" },
          },
        },
      },
    },
    components: {
      schemas: {
        SanitizedDoorMedia: {
          type: "object",
          description:
            "Optional sanitized AI media attachment returned ONLY on unlocked Gift Doors (strictly withheld on locked doors per ADR-0005). Omitted on plain-text doors.",
          required: ["media_type", "media_kind", "url", "web_playback_url"],
          properties: {
            media_type: {
              type: "string",
              enum: [...VALID_MEDIA_TYPES],
              description: "Media category: audio, image, or video.",
            },
            media_kind: {
              type: "string",
              enum: [...VALID_MEDIA_KINDS],
              description: "AI Gift Magic modality: voice, song, card, or video.",
            },
            url: {
              type: "string",
              format: "uri",
              description: "Normalized site-hosted HTTPS R2 asset URL on customadventcalendar.app.",
            },
            cover_url: {
              type: "string",
              format: "uri",
              description: "Optional normalized site-hosted HTTPS cover/poster image URL.",
            },
            web_playback_url: {
              type: "string",
              format: "uri",
              description: "Direct customadventcalendar.app link to listen/watch this Gift Door in the browser.",
            },
          },
        },
      },
    },
  };
}

export function buildLlmsTxt(publicOrigin: string, mainSiteOrigin: string): string {
  const base = publicOrigin.replace(/\/+$/, "");
  const web = mainSiteOrigin.replace(/\/+$/, "");

  return `# Custom Advent Calendar — AI & MCP Gateway

> Remote MCP Server (Streamable HTTP), OpenAPI 3.1 REST gateway, zero-OAuth social Share Packs, and dynamic OG Share Shortlinks for ${web}/.

## Official Brand & Web App
- Main Website: ${web}/
- Remote MCP Endpoint (Streamable HTTP): ${base}/mcp
- OpenAPI 3.1 Specification: ${base}/openapi.json
- Read-Only Demo Calendar Code: ${DEMO_CALENDAR_CODE}
- Demo Share Shortlink: ${base}/s/${DEMO_CALENDAR_CODE}
- Demo Dynamic OG Card: ${base}/og/${DEMO_CALENDAR_CODE}

## Available MCP Tools (5 Canonical Tools)
1. \`get_calendar_status\`: Inspect a Calendar's non-spoiler metadata, Golden Upgrade badge, wrapped progress, and 24-door Unlock Gate countdowns using an exact 10-character Calendar Code or \`${DEMO_CALENDAR_CODE}\`.
2. \`open_gift_door\`: Unwrap Gift Doors (days 1–24, \`today\`, or \`all_unlocked\`) under strict server-side December 1–24 Unlock Gate enforcement in any valid IANA timezone (default UTC). Unlocked doors include notes plus optional sanitized AI media metadata (\`audio\`/\`image\`/\`video\`) and a direct web playback link; locked doors never expose notes or media URLs.
3. \`create_calendar\`: Create a \`friends\` (Friends Fill) or \`solo\` (Make For Someone) Calendar, with optional single-call 24-door batch sealing in \`solo\` mode and a one-time Owner Key claim link.
4. \`seal_gift_door\`: Seal a holiday note (1–200 chars, no URLs), winter sticker, optional envelope label, and sender name (or Secret Snowman) into a Friends Fill Calendar.
5. \`prepare_social_share\`: Generate a zero-OAuth Share Pack for X, WhatsApp, Telegram, Threads, Reddit, Facebook, Instagram, or TikTok using \`/s/{code}\` dynamic OG shortlinks without leaking private Gift Door text.

## Security & Privacy Guarantees
- **Server-Side Unlock Gate**: Future December Gift Doors can never be unwrapped early via AI.
- **Zero Enumeration**: Exact 10-character Calendar Codes only; no listing or search endpoints exist.
- **Zero-OAuth & Privacy-First Sharing**: Private Gift Door messages are never placed into public share URLs or OG preview cards.
- **Zero PII Telemetry**: Aggregate route/tool/status metrics only; Calendar Codes, names, and notes are never logged.
`;
}

export function renderOpenApiResponse(publicOrigin: string, mainSiteOrigin: string): Response {
  return jsonResponse(buildOpenApiSpec(publicOrigin, mainSiteOrigin), 200, {
    cors: true,
    extraHeaders: {
      "Cache-Control": "public, max-age=300",
    },
  });
}

export function renderLlmsTxtResponse(publicOrigin: string, mainSiteOrigin: string): Response {
  const headers = new Headers({
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "public, max-age=300",
  });
  applyStandardHeaders(headers, { cors: true });
  return new Response(buildLlmsTxt(publicOrigin, mainSiteOrigin), { status: 200, headers });
}

export function renderGatewayIndexResponse(publicOrigin: string, mainSiteOrigin: string): Response {
  const base = publicOrigin.replace(/\/+$/, "");
  return jsonResponse(
    {
      name: "customadventcalendar-mcp",
      version: "1.0.0",
      mainSite: mainSiteOrigin.replace(/\/+$/, ""),
      endpoints: {
        mcp: `${base}/mcp`,
        openapi: `${base}/openapi.json`,
        llmsTxt: `${base}/llms.txt`,
        demoStatus: `${base}/v1/calendars/${DEMO_CALENDAR_CODE}`,
        demoShortlink: `${base}/s/${DEMO_CALENDAR_CODE}`,
        demoOgCard: `${base}/og/${DEMO_CALENDAR_CODE}`,
      },
      demoCalendarCode: DEMO_CALENDAR_CODE,
    },
    200,
    { cors: true },
  );
}
