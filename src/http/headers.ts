import { DEFAULT_MCP_PROTOCOL_VERSION } from "../mcp/protocol.js";

export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "interest-cohort=()",
};

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Authorization",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

export function applyStandardHeaders(
  headers: Headers,
  options: { cors?: boolean; mcpVersion?: string; sessionId?: string; noindex?: boolean } = {},
): Headers {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  if (options.cors) {
    for (const [key, value] of Object.entries(CORS_HEADERS)) {
      headers.set(key, value);
    }
  }
  if (options.mcpVersion) {
    headers.set("MCP-Protocol-Version", options.mcpVersion || DEFAULT_MCP_PROTOCOL_VERSION);
  }
  if (options.sessionId) {
    headers.set("Mcp-Session-Id", options.sessionId);
  }
  if (options.noindex) {
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return headers;
}

export function jsonResponse(
  body: unknown,
  status = 200,
  options: {
    cors?: boolean;
    mcpVersion?: string;
    sessionId?: string;
    extraHeaders?: Record<string, string>;
  } = {},
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...(options.extraHeaders ?? {}),
  });
  applyStandardHeaders(headers, {
    cors: options.cors ?? true,
    mcpVersion: options.mcpVersion,
    sessionId: options.sessionId,
  });
  return new Response(JSON.stringify(body), { status, headers });
}
