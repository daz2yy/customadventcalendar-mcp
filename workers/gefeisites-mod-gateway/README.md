# GeFeiSites Moderation Gateway (`gefeisites-mod-gateway`)

Standalone `$0` Cloudflare Worker implementing GeFeiSites's `seeapi_base` NSFW moderation protocol on top of Cloudflare Workers AI (`env.AI`), deployed to Custom Domain **`https://mod.customadventcalendar.app`**.

## Required `seeapi_base` URL

Configure GeFeiSites Engine Settings (`AI 设置`) with:

- **`seeapi_base`**: `https://mod.customadventcalendar.app`
- **`seeapi_key`**: Bearer token stored in macOS Keychain (`gefeisites-mod-gateway-token`) and Cloudflare Worker Secret (`MOD_GATEWAY_TOKEN`)

> **Why `https://mod.customadventcalendar.app` is required (do NOT use `*.workers.dev`):**
> Cloudflare blocks same-account Worker-to-`*.workers.dev` `fetch()` subrequests with `HTTP 404` (`error code: 1042`), causing GeFeiSites's server-side `tokencheck.ts` (`GET ${seeapi_base}/v1/credits`) and runtime moderation calls to fail. Binding `mod.customadventcalendar.app` via `custom_domain: true` in [`wrangler.jsonc`](wrangler.jsonc) allows same-account Cloudflare Workers to reach the gateway over HTTPS cleanly.

## Endpoints

- `GET /healthz` (unauthenticated) — returns `{ "ok": true, "service": "gefeisites-mod-gateway" }`
- `GET /v1/credits` (Bearer auth) — returns `{ "total_credit": 999999, "credits": 999999 }`
- `POST /v1/inferences` (Bearer auth, optional `Idempotency-Key`) — supports `text-nsfw-filter` (`text-moderation`) and `nsfw-filter-2` (`image-moderation`)
- `GET /v1/inferences/:id` (Bearer auth) — looks up cached inference results

## Deploy & Smoke Verification

From the repository root:

```bash
npm run typecheck
npm test
npm run build:mod-gateway
npm run deploy:mod-gateway

# Smoke-verify against https://mod.customadventcalendar.app without printing the token:
MOD_GATEWAY_TOKEN="$(security find-generic-password -a "$USER" -s 'gefeisites-mod-gateway-token' -w | tr -d '\n')" \
  npm run smoke:mod-gateway
```
