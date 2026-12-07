# Custom Advent Calendar — AI & MCP Gateway

Standalone TypeScript Cloudflare Worker powering **`https://mcp.customadventcalendar.app`** for [`customadventcalendar.app`](https://customadventcalendar.app/).

## Capabilities

- **Remote MCP Server (`POST /mcp`)**: Stateless Streamable HTTP JSON-RPC 2.0 server exposing 5 canonical tools:
  1. `get_calendar_status` — Non-spoiler 24-door overview, Golden Upgrade badge, and Unlock Gate countdowns.
  2. `open_gift_door` — Strict server-side December 1–24 Unlock Gate (`1–24`, `"today"`, or `"all_unlocked"`) in any valid IANA timezone (default UTC), returning unlocked notes, optional sanitized AI media metadata (`audio`/`image`/`video` + `web_playback_url`), and main-site visual/retention hooks (`utm_source=mcp`). Locked doors strictly withhold both notes and media URLs (ADR-0005).
  3. `create_calendar` — Create `friends` (Friends Fill) or `solo` (Make For Someone, with optional single-call 24-door batch sealing) Calendars with a one-time `Owner Key` browser claim link.
  4. `seal_gift_door` — Seal a holiday note, winter sticker, optional envelope label, and sender nickname (or `Secret Snowman`) into a `Friends Fill` Calendar (explicit day or auto-picked first empty door).
  5. `prepare_social_share` — Zero-OAuth, privacy-first `Share Pack` for X, WhatsApp, Telegram, Threads, Reddit, Facebook, Instagram, and TikTok using `/s/{code}` dynamic OG shortlinks.
- **OpenAPI 3.1 REST Gateway (`/v1/*`, `/openapi.json`, `/llms.txt`)**: Parity REST endpoints with CORS enabled and zero enumeration (no Calendar listing or search endpoints).
- **Dynamic OG Share Shortlinks (`GET /s/{code}`, `GET /og/{code}`)**: Serves `noindex` dynamic Open Graph HTML + 1200×630 festive SVG cards to social link crawlers and redirects human browsers (`302`) to `customadventcalendar.app` with UTM attribution.
- **Built-In Read-Only Demo Calendar (`DEMO2-XMAS6`)**: Works out-of-the-box for MCP trials and directory reviews without creating upstream test data; rejects all writes.

## Architecture & Seams

- **Single External Seam**: `createApp(deps)` in [`src/app.ts`](src/app.ts) exposes one `fetch(request)` handler across all MCP, REST, discovery, and OG routes.
- **Three Injected Internal Seams**:
  - `CalendarStoreAdapter`: `GeFeiSitesHttpAdapter` (production `/_p/*` wire client with ephemeral cookie jar & Turnstile graceful fallback) / `InMemoryCalendarStoreAdapter` (tests).
  - `Clock`: `SystemClock` / `FixedClock`.
  - `RateLimiterAdapter`: `KvRateLimiterAdapter` (production Cloudflare KV when `RATE_LIMIT_KV` is bound, with isolate fallback) / `InMemoryRateLimiterAdapter` (tests).
- **Zero-PII Telemetry**: Logs only normalized route, HTTP method, MCP method/tool name, status bucket, rate-limit bucket, static error code, and duration — never Calendar Codes, names, gift text, or IP addresses.

## Local Development & Verification

```bash
npm install
npm run typecheck
npm test
npm run build
```

Run the Worker locally and execute the smoke verification script:

```bash
npm run dev
# In another terminal:
node scripts/smoke-live.mjs --base-url http://127.0.0.1:8787
```

## Production Deployment (`mcp.customadventcalendar.app`)

1. Authenticate Wrangler with Cloudflare:
   ```bash
   npx wrangler login
   # or export CLOUDFLARE_API_TOKEN=<token-with-workers-and-dns-permissions>
   ```
2. (Recommended) Provision a Cloudflare KV namespace for cross-isolate rate limiting and uncomment `[[kv_namespaces]]` in `wrangler.toml`:
   ```bash
   npx wrangler kv namespace create RATE_LIMIT_KV
   ```
3. Deploy and run live smoke checks:
   ```bash
   npm run deploy
   npm run smoke:live
   ```

## Companion Worker: GeFeiSites Moderation Gateway (`mod.customadventcalendar.app`)

[`workers/gefeisites-mod-gateway/`](workers/gefeisites-mod-gateway/README.md) hosts the standalone `$0` Cloudflare Workers AI (`env.AI`) NSFW moderation gateway (`gefeisites-mod-gateway`) compatible with GeFeiSites's `seeapi_base` protocol (`/v1/credits`, `/v1/inferences`, `/v1/inferences/:id`).

- **Required `seeapi_base` for same-account GeFeiSites engines**: **`https://mod.customadventcalendar.app`**
- **Why not `*.workers.dev`**: Cloudflare blocks same-account Worker-to-`*.workers.dev` `fetch()` subrequests with `HTTP 404` (`error code: 1042`). Binding the Custom Domain `mod.customadventcalendar.app` in `workers/gefeisites-mod-gateway/wrangler.jsonc` allows GeFeiSites Workers on the same Cloudflare account to reach `/v1/credits` and `/v1/inferences` cleanly.
- Deploy and smoke-verify:
  ```bash
  npm run deploy:mod-gateway
  MOD_GATEWAY_TOKEN="$(security find-generic-password -a "$USER" -s 'gefeisites-mod-gateway-token' -w | tr -d '\n')" \
    npm run smoke:mod-gateway
  ```
