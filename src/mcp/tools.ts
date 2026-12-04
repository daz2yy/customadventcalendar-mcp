import {
  DEMO_CALENDAR_CODE,
  SHARE_INTENTS,
  SOCIAL_PLATFORMS,
  SUPPORTED_LANGUAGES,
  VALID_MODES,
  VALID_STICKERS,
  VALID_THEMES,
} from "../types.js";

export interface McpToolDefinition {
  name:
    | "get_calendar_status"
    | "open_gift_door"
    | "create_calendar"
    | "seal_gift_door"
    | "prepare_social_share";
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "get_calendar_status",
    title: "Get Calendar Status",
    description:
      `Inspect a 24-day Custom Advent Calendar by its exact 10-character Calendar Code or share link (or try the built-in read-only Demo Calendar '${DEMO_CALENDAR_CODE}'). Returns non-spoiler metadata, Golden Upgrade badge status, wrapped progress, and per-door Unlock Gate countdowns. Never exposes sealed Gift Door messages, AI media attachments, or lists other Calendars.`,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["calendarCode"],
      properties: {
        calendarCode: {
          type: "string",
          description: `Exact 10-character Calendar Code, full customadventcalendar.app link, Share Shortlink, or '${DEMO_CALENDAR_CODE}' for the read-only Demo Calendar.`,
        },
        timezone: {
          type: "string",
          description:
            "Optional IANA timezone (e.g. 'America/New_York', 'Asia/Tokyo', 'Europe/London'). Defaults to 'UTC'. Numeric offsets are rejected.",
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "open_gift_door",
    title: "Open Gift Door",
    description:
      "Unwrap one or more unlocked Gift Doors (days 1–24, 'today', or 'all_unlocked') on a Calendar. Strictly enforces the server-side December 1–24 Unlock Gate in the provided IANA timezone (default UTC). Future doors remain sealed with non-spoiler countdown metadata (never exposing notes or AI media URLs); unlocked doors return full notes, optional sanitized AI media metadata (media_type, media_kind, site-hosted R2 url, optional cover_url, and web_playback_url for audio/image/video gifts), plus web hooks for Story PNG, Keepsake PNG, Fill One Back, and .ics reminders.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["calendarCode", "day"],
      properties: {
        calendarCode: {
          type: "string",
          description: `Exact 10-character Calendar Code, Calendar URL, or '${DEMO_CALENDAR_CODE}'.`,
        },
        day: {
          oneOf: [
            { type: "integer", minimum: 1, maximum: 24 },
            { type: "string", enum: ["today", "all_unlocked"] },
          ],
          description:
            "Gift Door day number (1–24), 'today' (resolved in the requested timezone), or 'all_unlocked' (every unlocked door up to today).",
        },
        timezone: {
          type: "string",
          description: "Optional IANA timezone (defaults to 'UTC').",
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "create_calendar",
    title: "Create Calendar",
    description:
      "Create a new 24-day Custom Advent Calendar in either 'friends' (Friends Fill) or 'solo' (Make For Someone) mode. In 'solo' mode, you may optionally batch-seal up to 24 Gift Doors in a single call. Returns the Calendar Code, Share Shortlink, direct web URL, and a one-time Owner Key claim link (which must be saved privately).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["mode", "recipientName"],
      properties: {
        mode: {
          type: "string",
          enum: [...VALID_MODES],
          description: "'friends' for Friends Fill collaborative mode, or 'solo' for Make For Someone 1-on-1 mode.",
        },
        recipientName: {
          type: "string",
          minLength: 1,
          maxLength: 28,
          description: "Recipient's display name (1–28 characters, no URLs).",
        },
        creatorName: {
          type: "string",
          minLength: 1,
          maxLength: 28,
          description: "Optional Creator name shown on 'solo' (Make For Someone) Calendars (1–28 characters, no URLs).",
        },
        theme: {
          type: "string",
          enum: [...VALID_THEMES],
          default: "alpine-village",
          description: "Visual winter theme palette.",
        },
        seasonYear: {
          type: "integer",
          minimum: 2024,
          maximum: 2100,
          description: "Optional December season year (defaults to current season 2026).",
        },
        doors: {
          type: "array",
          maxItems: 24,
          description: "Optional batch of up to 24 Gift Doors to seal immediately (only valid in 'solo' mode).",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["day", "message"],
            properties: {
              day: { type: "integer", minimum: 1, maximum: 24 },
              message: {
                type: "string",
                minLength: 1,
                maxLength: 200,
                description: "Gift note (1–200 characters, no URLs).",
              },
              sticker: {
                type: "string",
                enum: [...VALID_STICKERS],
                default: "gift",
              },
              label: {
                type: "string",
                maxLength: 18,
                description: "Optional short envelope hint label (<=18 characters, no URLs).",
              },
            },
          },
        },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "seal_gift_door",
    title: "Seal Gift Door",
    description:
      "Seal a holiday note, winter sticker, optional envelope label, and sender nickname (or anonymous Secret Snowman) into a Friends Fill Calendar. Automatically picks the first empty Gift Door if `day` is omitted. Rejects writes against 'solo' Calendars and the read-only Demo Calendar.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["calendarCode", "message"],
      properties: {
        calendarCode: {
          type: "string",
          description: "Exact 10-character Calendar Code or share link of a Friends Fill Calendar.",
        },
        day: {
          type: "integer",
          minimum: 1,
          maximum: 24,
          description: "Optional day number (1–24). Omit to automatically select the first empty Gift Door.",
        },
        message: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "Gift note text (1–200 characters, no URLs).",
        },
        senderName: {
          type: "string",
          minLength: 1,
          maxLength: 28,
          description: "Contributor display name (1–28 characters). Required unless anonymous=true.",
        },
        anonymous: {
          type: "boolean",
          default: false,
          description: "When true, signs the Gift Door as 'Secret Snowman'.",
        },
        sticker: {
          type: "string",
          enum: [...VALID_STICKERS],
          default: "snowflake",
          description: "Winter envelope sticker icon.",
        },
        label: {
          type: "string",
          maxLength: 18,
          description: "Optional envelope hint label (<=18 characters, no URLs).",
        },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "prepare_social_share",
    title: "Prepare Social Share Pack",
    description:
      "Generate a zero-OAuth, privacy-first Share Pack tailored for X, WhatsApp, Telegram, Threads, Reddit, Facebook, Instagram, or TikTok. Always uses a dynamic OG Share Shortlink (/s/{code}) and keeps copy and OG images strictly sanitized by default. Only includes an unlocked Gift Door quote inside `draftCopy` when `includeUnlockedQuote` is true and the server Unlock Gate confirms the door is open—never embedding private text in URLs or OG images.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["calendarCode", "platform", "intent"],
      properties: {
        calendarCode: {
          type: "string",
          description: `Exact 10-character Calendar Code, Calendar URL, or '${DEMO_CALENDAR_CODE}'.`,
        },
        platform: {
          type: "string",
          enum: [...SOCIAL_PLATFORMS],
          description: "Target social platform.",
        },
        intent: {
          type: "string",
          enum: [...SHARE_INTENTS],
          description: "Sharing goal: invite friends to fill doors, send Calendar to recipient, or share an unwrapped door.",
        },
        day: {
          type: "integer",
          minimum: 1,
          maximum: 24,
          description: "Optional Gift Door day (1–24). Required when includeUnlockedQuote=true.",
        },
        language: {
          type: "string",
          enum: [...SUPPORTED_LANGUAGES],
          default: "en",
          description: "Copy language (en, es, pt, fr, de, zh).",
        },
        includeUnlockedQuote: {
          type: "boolean",
          default: false,
          description: "Explicit opt-in to include an unlocked Gift Door excerpt inside draftCopy only (never placed in URLs or OG images).",
        },
        timezone: {
          type: "string",
          description: "Optional IANA timezone used for Unlock Gate verification when includeUnlockedQuote=true (defaults to 'UTC').",
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
];
