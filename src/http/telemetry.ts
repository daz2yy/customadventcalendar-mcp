import {
  NormalizedRoute,
  StatusBucket,
  TelemetrySink,
  ZeroPiiTelemetryEvent,
} from "../types.js";

export function normalizeRoute(pathname: string): NormalizedRoute {
  if (pathname === "/" || pathname === "") return "/";
  if (pathname === "/health") return "/health";
  if (pathname === "/mcp") return "/mcp";
  if (pathname === "/openapi.json") return "/openapi.json";
  if (pathname === "/llms.txt") return "/llms.txt";
  if (pathname === "/v1/calendars") return "/v1/calendars";
  if (/^\/v1\/calendars\/[^/]+$/.test(pathname)) return "/v1/calendars/:code";
  if (/^\/v1\/calendars\/[^/]+\/doors$/.test(pathname)) return "/v1/calendars/:code/doors";
  if (/^\/v1\/calendars\/[^/]+\/doors\/[^/]+$/.test(pathname)) {
    return "/v1/calendars/:code/doors/:day";
  }
  if (/^\/v1\/calendars\/[^/]+\/share-pack$/.test(pathname)) {
    return "/v1/calendars/:code/share-pack";
  }
  if (/^\/s\/[^/]+$/.test(pathname)) return "/s/:code";
  if (/^\/og\/[^/]+$/.test(pathname)) return "/og/:code";
  return "/other";
}

export function toStatusBucket(status: number): StatusBucket {
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  return "5xx";
}

/**
 * Default production zero-PII structured JSON telemetry sink.
 * Never logs Calendar Codes, visitor names, IP addresses, or gift messages.
 */
export class ConsoleZeroPiiTelemetrySink implements TelemetrySink {
  emit(record: ZeroPiiTelemetryEvent): void {
    const safeRecord: ZeroPiiTelemetryEvent = {
      event: "gateway_request",
      route: record.route,
      method: record.method,
      statusBucket: record.statusBucket,
      rateLimitBucket: record.rateLimitBucket,
      durationMs: Math.max(0, Math.round(record.durationMs)),
      ...(record.mcpMethod ? { mcpMethod: record.mcpMethod } : {}),
      ...(record.mcpTool ? { mcpTool: record.mcpTool } : {}),
      ...(record.errorCode ? { errorCode: record.errorCode } : {}),
    };
    console.log(JSON.stringify(safeRecord));
  }
}
