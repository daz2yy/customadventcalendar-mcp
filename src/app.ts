import { CalendarService, RequestContext } from "./domain/calendarService.js";
import {
  renderGatewayIndexResponse,
  renderLlmsTxtResponse,
  renderOpenApiResponse,
} from "./http/discovery.js";
import { applyStandardHeaders, jsonResponse } from "./http/headers.js";
import { renderOgCardResponse } from "./http/ogCard.js";
import { handleRestRequest } from "./http/rest.js";
import { renderShareShortlinkResponse } from "./http/shareShortlink.js";
import {
  ConsoleZeroPiiTelemetrySink,
  normalizeRoute,
  toStatusBucket,
} from "./http/telemetry.js";
import { DEFAULT_MCP_PROTOCOL_VERSION, handleMcpPost } from "./mcp/protocol.js";
import {
  AppDependencies,
  DEFAULT_MAIN_SITE_ORIGIN,
  DEFAULT_PUBLIC_ORIGIN,
  DEFAULT_SEASON_YEAR,
  DomainError,
} from "./types.js";

export interface AppInstance {
  fetch(request: Request): Promise<Response>;
}

function extractClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded && forwarded.trim()) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  const realIp = request.headers.get("x-real-ip");
  if (realIp && realIp.trim()) return realIp.trim();
  return "127.0.0.1";
}

/**
 * Single external seam for the Custom Advent Calendar AI & MCP Gateway.
 * Exposes /mcp (Streamable HTTP), /v1/* REST JSON, /openapi.json, /llms.txt,
 * /s/{code} Share Shortlinks, and /og/{code} dynamic OG preview cards.
 */
export function createApp(deps: AppDependencies): AppInstance {
  const mainSiteOrigin = (deps.config?.mainSiteOrigin ?? DEFAULT_MAIN_SITE_ORIGIN).replace(
    /\/+$/,
    "",
  );
  const configuredPublicOrigin = (
    deps.config?.publicOrigin ?? DEFAULT_PUBLIC_ORIGIN
  ).replace(/\/+$/, "");
  const defaultSeasonYear = deps.config?.defaultSeasonYear ?? DEFAULT_SEASON_YEAR;
  const telemetry = deps.telemetry ?? new ConsoleZeroPiiTelemetrySink();

  const service = new CalendarService({
    store: deps.store,
    clock: deps.clock,
    rateLimiter: deps.rateLimiter,
    config: {
      mainSiteOrigin,
      publicOrigin: configuredPublicOrigin,
      defaultSeasonYear,
    },
  });

  return {
    async fetch(request: Request): Promise<Response> {
      const startedAt = Date.now();
      const url = new URL(request.url);
      const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
      const method = request.method.toUpperCase();
      const route = normalizeRoute(pathname);

      let mcpMethod: string | undefined;
      let mcpTool: string | undefined;
      let errorCode: string | undefined;
      let rateLimited = false;
      let response: Response;

      const finish = (res: Response): Response => {
        telemetry.emit({
          event: "gateway_request",
          route,
          method,
          mcpMethod,
          mcpTool,
          statusBucket: toStatusBucket(res.status),
          rateLimitBucket: rateLimited ? "limited" : "ok",
          errorCode,
          durationMs: Date.now() - startedAt,
        });
        return res;
      };

      // CORS preflight
      if (method === "OPTIONS") {
        const headers = new Headers();
        applyStandardHeaders(headers, { cors: true });
        return finish(new Response(null, { status: 204, headers }));
      }

      const clientIp = extractClientIp(request);

      // Health & root discovery
      if (pathname === "/health" && method === "GET") {
        return finish(
          jsonResponse({ ok: true, service: "customadventcalendar-mcp" }, 200, { cors: true }),
        );
      }

      if ((pathname === "/" || pathname === "") && method === "GET") {
        return finish(renderGatewayIndexResponse(configuredPublicOrigin, mainSiteOrigin));
      }

      if (pathname === "/openapi.json" && method === "GET") {
        return finish(renderOpenApiResponse(configuredPublicOrigin, mainSiteOrigin));
      }

      if (pathname === "/llms.txt" && method === "GET") {
        return finish(renderLlmsTxtResponse(configuredPublicOrigin, mainSiteOrigin));
      }

      // Remote MCP Streamable HTTP endpoint (/mcp)
      if (pathname === "/mcp") {
        if (method === "POST") {
          const ctx: RequestContext = {
            clientIp,
            sourceChannel: "mcp",
            publicOrigin: configuredPublicOrigin,
          };
          const mcpResult = await handleMcpPost(request, service, ctx);
          mcpMethod = mcpResult.meta.mcpMethod;
          mcpTool = mcpResult.meta.mcpTool;
          errorCode = mcpResult.meta.errorCode;
          rateLimited = Boolean(mcpResult.meta.rateLimited);

          if (mcpResult.body === null) {
            const headers = new Headers();
            applyStandardHeaders(headers, {
              cors: true,
              mcpVersion: mcpResult.meta.protocolVersion ?? DEFAULT_MCP_PROTOCOL_VERSION,
              sessionId: mcpResult.meta.sessionId,
            });
            return finish(new Response(null, { status: mcpResult.status, headers }));
          }

          return finish(
            jsonResponse(mcpResult.body, mcpResult.status, {
              cors: true,
              mcpVersion: mcpResult.meta.protocolVersion ?? DEFAULT_MCP_PROTOCOL_VERSION,
              sessionId: mcpResult.meta.sessionId,
            }),
          );
        }

        if (method === "DELETE") {
          const headers = new Headers();
          applyStandardHeaders(headers, {
            cors: true,
            mcpVersion: DEFAULT_MCP_PROTOCOL_VERSION,
          });
          return finish(new Response(null, { status: 204, headers }));
        }

        errorCode = "METHOD_NOT_ALLOWED";
        return finish(
          jsonResponse(
            {
              error: "METHOD_NOT_ALLOWED",
              message:
                "This MCP Streamable HTTP endpoint accepts JSON-RPC 2.0 requests via POST /mcp.",
            },
            405,
            {
              cors: true,
              mcpVersion: DEFAULT_MCP_PROTOCOL_VERSION,
              extraHeaders: { Allow: "POST, DELETE, OPTIONS" },
            },
          ),
        );
      }

      // Share Shortlink: GET /s/{code}
      const shortMatch = /^\/s\/([^/]+)$/.exec(pathname);
      if (shortMatch?.[1] && (method === "GET" || method === "HEAD")) {
        try {
          const rawCode = decodeURIComponent(shortMatch[1]);
          const summary = await service.getPublicCardSummary(rawCode);
          response = renderShareShortlinkResponse(request, summary, {
            publicOrigin: configuredPublicOrigin,
            mainSiteOrigin,
          });
          if (method === "HEAD") {
            return finish(
              new Response(null, { status: response.status, headers: response.headers }),
            );
          }
          return finish(response);
        } catch (err) {
          if (err instanceof DomainError) {
            errorCode = err.code;
            const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8" });
            applyStandardHeaders(headers, { noindex: true });
            return finish(new Response(err.message, { status: err.httpStatus, headers }));
          }
          errorCode = "INTERNAL_ERROR";
          const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8" });
          applyStandardHeaders(headers, { noindex: true });
          return finish(new Response("Unable to load Share Shortlink.", { status: 500, headers }));
        }
      }

      // Dynamic OG Preview Card: GET /og/{code} (or /og/{code}.svg)
      const ogMatch = /^\/og\/([^/]+?)(?:\.svg)?$/i.exec(pathname);
      if (ogMatch?.[1] && (method === "GET" || method === "HEAD")) {
        try {
          const rawCode = decodeURIComponent(ogMatch[1]);
          const summary = await service.getPublicCardSummary(rawCode);
          response = renderOgCardResponse(summary);
          if (method === "HEAD") {
            return finish(
              new Response(null, { status: response.status, headers: response.headers }),
            );
          }
          return finish(response);
        } catch (err) {
          if (err instanceof DomainError) {
            errorCode = err.code;
            const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8" });
            applyStandardHeaders(headers, { cors: true, noindex: true });
            return finish(new Response(err.message, { status: err.httpStatus, headers }));
          }
          errorCode = "INTERNAL_ERROR";
          const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8" });
          applyStandardHeaders(headers, { cors: true, noindex: true });
          return finish(new Response("Unable to render OG card.", { status: 500, headers }));
        }
      }

      // OpenAPI REST v1 endpoints
      if (pathname.startsWith("/v1/")) {
        const ctx: RequestContext = {
          clientIp,
          sourceChannel: "rest",
          publicOrigin: configuredPublicOrigin,
        };
        const restResult = await handleRestRequest(request, url, service, ctx);
        if (restResult) {
          errorCode = restResult.errorCode;
          rateLimited = Boolean(restResult.rateLimited);
          return finish(restResult.response);
        }
      }

      errorCode = "NOT_FOUND";
      return finish(
        jsonResponse(
          {
            error: "NOT_FOUND",
            message: "Route not found. See /llms.txt or /openapi.json for supported endpoints.",
          },
          404,
          { cors: true },
        ),
      );
    },
  };
}
