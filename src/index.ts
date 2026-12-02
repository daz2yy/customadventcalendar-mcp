import { SystemClock } from "./adapters/clock.js";
import { GeFeiSitesHttpAdapter } from "./adapters/gefeiSitesStore.js";
import {
  InMemoryRateLimiterAdapter,
  KvNamespaceLike,
  KvRateLimiterAdapter,
} from "./adapters/rateLimiter.js";
import { createApp } from "./app.js";
import {
  DEFAULT_MAIN_SITE_ORIGIN,
  DEFAULT_PUBLIC_ORIGIN,
  DEFAULT_SEASON_YEAR,
} from "./types.js";

export interface WorkerEnv {
  UPSTREAM_ORIGIN?: string;
  MAIN_SITE_ORIGIN?: string;
  PUBLIC_ORIGIN?: string;
  DEFAULT_SEASON_YEAR?: string;
  RATE_LIMIT_KV?: KvNamespaceLike;
}

const isolateFallbackLimiter = new InMemoryRateLimiterAdapter();

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const upstreamOrigin = env.UPSTREAM_ORIGIN || DEFAULT_MAIN_SITE_ORIGIN;
    const mainSiteOrigin = env.MAIN_SITE_ORIGIN || DEFAULT_MAIN_SITE_ORIGIN;
    const publicOrigin = env.PUBLIC_ORIGIN || DEFAULT_PUBLIC_ORIGIN;
    const parsedYear = Number.parseInt(env.DEFAULT_SEASON_YEAR || "", 10);
    const defaultSeasonYear =
      Number.isInteger(parsedYear) && parsedYear >= 2024 ? parsedYear : DEFAULT_SEASON_YEAR;

    const clock = new SystemClock();
    const store = new GeFeiSitesHttpAdapter({
      upstreamOrigin,
      defaultSeasonYear,
    });
    const rateLimiter = env.RATE_LIMIT_KV
      ? new KvRateLimiterAdapter(env.RATE_LIMIT_KV, clock)
      : isolateFallbackLimiter;

    const app = createApp({
      store,
      clock,
      rateLimiter,
      config: {
        mainSiteOrigin,
        publicOrigin,
        defaultSeasonYear,
      },
    });

    return app.fetch(request);
  },
};
