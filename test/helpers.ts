import { FixedClock } from "../src/adapters/clock.js";
import {
  InMemoryCalendarStoreAdapter,
  InMemoryStoreOptions,
} from "../src/adapters/inMemoryStore.js";
import { InMemoryRateLimiterAdapter } from "../src/adapters/rateLimiter.js";
import { AppInstance, createApp } from "../src/app.js";
import { TelemetrySink, ZeroPiiTelemetryEvent } from "../src/types.js";

export class CapturingTelemetrySink implements TelemetrySink {
  readonly events: ZeroPiiTelemetryEvent[] = [];

  emit(record: ZeroPiiTelemetryEvent): void {
    this.events.push(record);
  }
}

export interface TestHarness {
  app: AppInstance;
  store: InMemoryCalendarStoreAdapter;
  clock: FixedClock;
  rateLimiter: InMemoryRateLimiterAdapter;
  telemetry: CapturingTelemetrySink;
  mcpCall: (
    method: string,
    params?: Record<string, unknown>,
    options?: { id?: number | string; ip?: string; sessionId?: string },
  ) => Promise<{ status: number; headers: Headers; body: any }>;
  callTool: (
    name: string,
    args: Record<string, unknown>,
    options?: { ip?: string },
  ) => Promise<{ status: number; headers: Headers; isError: boolean; data: any; raw: any }>;
}

export function createTestHarness(options?: {
  nowIso?: string;
  storeOptions?: Omit<InMemoryStoreOptions, "clock">;
}): TestHarness {
  const clock = new FixedClock(options?.nowIso ?? "2026-12-02T12:00:00Z");
  const store = new InMemoryCalendarStoreAdapter({
    clock,
    ...(options?.storeOptions ?? {}),
  });
  const rateLimiter = new InMemoryRateLimiterAdapter(clock);
  const telemetry = new CapturingTelemetrySink();

  const app = createApp({
    store,
    clock,
    rateLimiter,
    telemetry,
    config: {
      mainSiteOrigin: "https://customadventcalendar.app",
      publicOrigin: "https://mcp.customadventcalendar.app",
      defaultSeasonYear: 2026,
    },
  });

  async function mcpCall(
    method: string,
    params?: Record<string, unknown>,
    opts?: { id?: number | string; ip?: string; sessionId?: string },
  ) {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "cf-connecting-ip": opts?.ip ?? "203.0.113.10",
    };
    if (opts?.sessionId) {
      headers["mcp-session-id"] = opts.sessionId;
    }

    const req = new Request("https://mcp.customadventcalendar.app/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(opts?.id === undefined ? { id: 1 } : { id: opts.id }),
        method,
        ...(params ? { params } : {}),
      }),
    });

    const res = await app.fetch(req);
    const text = await res.text();
    const body = text ? JSON.parse(text) : null;
    return { status: res.status, headers: res.headers, body };
  }

  async function callTool(
    name: string,
    args: Record<string, unknown>,
    opts?: { ip?: string },
  ) {
    const res = await mcpCall(
      "tools/call",
      { name, arguments: args },
      { ip: opts?.ip },
    );
    const result = res.body?.result;
    return {
      status: res.status,
      headers: res.headers,
      isError: Boolean(result?.isError),
      data: result?.structuredContent ?? (result?.content?.[0]?.text ? JSON.parse(result.content[0].text) : res.body),
      raw: res.body,
    };
  }

  return { app, store, clock, rateLimiter, telemetry, mcpCall, callTool };
}
