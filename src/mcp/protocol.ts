import { CalendarService, RequestContext } from "../domain/calendarService.js";
import { DomainError } from "../types.js";
import { MCP_TOOLS } from "./tools.js";

export const SUPPORTED_MCP_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;
export const DEFAULT_MCP_PROTOCOL_VERSION = "2025-03-26";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

interface JsonRpcErrorResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: Record<string, unknown>;
  };
}

type JsonRpcResponse = JsonRpcSuccess | JsonRpcErrorResponse;

export interface McpExecutionMeta {
  mcpMethod?: string;
  mcpTool?: string;
  errorCode?: string;
  rateLimited?: boolean;
  sessionId?: string;
  protocolVersion?: string;
}

export interface McpHttpResult {
  status: number;
  body: unknown | null;
  meta: McpExecutionMeta;
}

function makeError(
  id: string | number | null,
  code: number,
  message: string,
  data?: Record<string, unknown>,
): JsonRpcErrorResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data ? { code, message, data } : { code, message },
  };
}

function negotiateVersion(clientVersion: unknown): string {
  if (
    typeof clientVersion === "string" &&
    (SUPPORTED_MCP_VERSIONS as readonly string[]).includes(clientVersion)
  ) {
    return clientVersion;
  }
  return DEFAULT_MCP_PROTOCOL_VERSION;
}

function formatToolSuccess(result: unknown): {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: unknown;
  isError: false;
} {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2),
      },
    ],
    structuredContent: result,
    isError: false,
  };
}

function formatToolError(err: DomainError): {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
  isError: true;
} {
  const payload: Record<string, unknown> = {
    error: err.code,
    message: err.message,
    ...(err.details ? { details: err.details } : {}),
  };
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
    isError: true,
  };
}

async function handleSingleMessage(
  msg: unknown,
  service: CalendarService,
  ctx: RequestContext,
  existingSessionId: string | null,
): Promise<{ response: JsonRpcResponse | null; meta: McpExecutionMeta }> {
  if (!msg || typeof msg !== "object") {
    return {
      response: makeError(null, -32600, "Invalid Request: expected JSON-RPC 2.0 object."),
      meta: { errorCode: "INVALID_JSONRPC" },
    };
  }

  const req = msg as Partial<JsonRpcRequest>;
  if (req.jsonrpc !== "2.0" || typeof req.method !== "string" || !req.method) {
    return {
      response: makeError(
        req.id ?? null,
        -32600,
        "Invalid Request: jsonrpc must be '2.0' and method must be a non-empty string.",
      ),
      meta: { errorCode: "INVALID_JSONRPC" },
    };
  }

  const isNotification = req.id === undefined;
  const id = req.id ?? null;

  if (req.method === "notifications/initialized" || req.method.startsWith("notifications/")) {
    return {
      response: null,
      meta: { mcpMethod: "notification" },
    };
  }

  if (req.method === "ping") {
    if (isNotification) {
      return { response: null, meta: { mcpMethod: "ping" } };
    }
    return {
      response: { jsonrpc: "2.0", id, result: {} },
      meta: { mcpMethod: "ping" },
    };
  }

  if (req.method === "initialize") {
    const protocolVersion = negotiateVersion(req.params?.protocolVersion);
    const sessionId = existingSessionId || crypto.randomUUID();
    return {
      response: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: "customadventcalendar-mcp",
            version: "1.0.0",
          },
          instructions:
            "Custom Advent Calendar MCP Server for customadventcalendar.app. Use exact 10-character Calendar Codes (or try 'DEMO2-XMAS6' for a read-only Demo Calendar). Server-side December 1–24 Unlock Gate is strictly enforced; private Gift Door messages and AI media attachments are never exposed early or leaked into public share URLs.",
        },
      },
      meta: {
        mcpMethod: "initialize",
        sessionId,
        protocolVersion,
      },
    };
  }

  if (req.method === "tools/list") {
    return {
      response: {
        jsonrpc: "2.0",
        id,
        result: {
          tools: MCP_TOOLS,
        },
      },
      meta: { mcpMethod: "tools/list" },
    };
  }

  if (req.method === "tools/call") {
    const params = req.params;
    if (!params || typeof params !== "object" || typeof params.name !== "string") {
      return {
        response: makeError(id, -32602, "Invalid params: expected { name, arguments }."),
        meta: { mcpMethod: "tools/call", errorCode: "INVALID_PARAMS" },
      };
    }

    const toolName = params.name;
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};

    try {
      let result: unknown;
      switch (toolName) {
        case "get_calendar_status":
          result = await service.getCalendarStatus(
            {
              calendarCode: args.calendarCode,
              timezone: args.timezone,
            },
            ctx,
          );
          break;
        case "open_gift_door":
          result = await service.openGiftDoor(
            {
              calendarCode: args.calendarCode,
              day: args.day,
              timezone: args.timezone,
            },
            ctx,
          );
          break;
        case "create_calendar":
          result = await service.createCalendar(
            {
              mode: args.mode,
              recipientName: args.recipientName,
              creatorName: args.creatorName,
              theme: args.theme,
              seasonYear: args.seasonYear,
              doors: args.doors,
            },
            ctx,
          );
          break;
        case "seal_gift_door":
          result = await service.sealGiftDoor(
            {
              calendarCode: args.calendarCode,
              day: args.day,
              message: args.message,
              senderName: args.senderName,
              anonymous: args.anonymous,
              sticker: args.sticker,
              label: args.label,
            },
            ctx,
          );
          break;
        case "prepare_social_share":
          result = await service.prepareSocialShare(
            {
              calendarCode: args.calendarCode,
              platform: args.platform,
              intent: args.intent,
              day: args.day,
              language: args.language,
              includeUnlockedQuote: args.includeUnlockedQuote,
              timezone: args.timezone,
            },
            ctx,
          );
          break;
        default:
          return {
            response: makeError(
              id,
              -32601,
              `Unknown tool '${toolName}'. Available tools: ${MCP_TOOLS.map((t) => t.name).join(", ")}.`,
            ),
            meta: { mcpMethod: "tools/call", errorCode: "UNKNOWN_TOOL" },
          };
      }

      return {
        response: {
          jsonrpc: "2.0",
          id,
          result: formatToolSuccess(result),
        },
        meta: { mcpMethod: "tools/call", mcpTool: toolName },
      };
    } catch (err) {
      if (err instanceof DomainError) {
        return {
          response: {
            jsonrpc: "2.0",
            id,
            result: formatToolError(err),
          },
          meta: {
            mcpMethod: "tools/call",
            mcpTool: toolName,
            errorCode: err.code,
            rateLimited: err.code === "RATE_LIMITED",
          },
        };
      }
      return {
        response: makeError(id, -32603, "Internal server error while executing tool."),
        meta: {
          mcpMethod: "tools/call",
          mcpTool: toolName,
          errorCode: "INTERNAL_ERROR",
        },
      };
    }
  }

  return {
    response: makeError(id, -32601, `Method '${req.method}' not found.`),
    meta: { mcpMethod: req.method, errorCode: "METHOD_NOT_FOUND" },
  };
}

export async function handleMcpPost(
  request: Request,
  service: CalendarService,
  ctx: RequestContext,
): Promise<McpHttpResult> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return {
      status: 400,
      body: makeError(null, -32700, "Parse error: invalid JSON body."),
      meta: { errorCode: "PARSE_ERROR" },
    };
  }

  const existingSessionId = request.headers.get("mcp-session-id");

  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return {
        status: 400,
        body: makeError(null, -32600, "Invalid Request: empty JSON-RPC batch."),
        meta: { errorCode: "INVALID_JSONRPC" },
      };
    }
    const responses: JsonRpcResponse[] = [];
    let combinedMeta: McpExecutionMeta = {};
    for (const item of payload) {
      const { response, meta } = await handleSingleMessage(
        item,
        service,
        ctx,
        existingSessionId,
      );
      combinedMeta = {
        ...combinedMeta,
        ...meta,
        rateLimited: Boolean(combinedMeta.rateLimited || meta.rateLimited),
      };
      if (response) {
        responses.push(response);
      }
    }
    if (responses.length === 0) {
      return { status: 202, body: null, meta: combinedMeta };
    }
    return { status: 200, body: responses, meta: combinedMeta };
  }

  const { response, meta } = await handleSingleMessage(
    payload,
    service,
    ctx,
    existingSessionId,
  );
  if (!response) {
    return { status: 202, body: null, meta };
  }
  return { status: 200, body: response, meta };
}
