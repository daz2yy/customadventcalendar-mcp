import { PublicCardSummary } from "../domain/calendarService.js";
import { THEME_PALETTES } from "../types.js";
import { applyStandardHeaders } from "./headers.js";

const CRAWLER_UA_RE =
  /twitterbot|facebookexternalhit|facebot|whatsapp|telegrambot|discordbot|slackbot|linkedinbot|imessage|applebot|pinterest|redditbot|threads|meta-externalagent|skypeuripreview|vkshare|embedly|snapchat|line-poker|quora link preview|outbrain/i;

const SAFE_UTM_MEDIUM_RE = /^[a-z0-9_-]{1,32}$/i;

export function isSocialCrawler(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return CRAWLER_UA_RE.test(userAgent);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeSrcParam(src: string | null): string {
  if (!src) return "shortlink";
  const clean = src.trim().toLowerCase();
  return SAFE_UTM_MEDIUM_RE.test(clean) ? clean : "shortlink";
}

function sanitizeDayParam(day: string | null): number | undefined {
  if (!day || !/^\d{1,2}$/.test(day.trim())) return undefined;
  const n = Number.parseInt(day.trim(), 10);
  return n >= 1 && n <= 24 ? n : undefined;
}

export function renderShareShortlinkResponse(
  request: Request,
  summary: PublicCardSummary,
  options: { publicOrigin: string; mainSiteOrigin: string },
): Response {
  const reqUrl = new URL(request.url);
  const src = sanitizeSrcParam(reqUrl.searchParams.get("src"));
  const day = sanitizeDayParam(reqUrl.searchParams.get("day"));

  const mainSiteOrigin = options.mainSiteOrigin.replace(/\/+$/, "");
  const publicOrigin = options.publicOrigin.replace(/\/+$/, "");

  const redirectUrl = new URL(`${mainSiteOrigin}/`);
  redirectUrl.searchParams.set("c", summary.calendarCode);
  redirectUrl.searchParams.set("utm_source", "social_share");
  redirectUrl.searchParams.set("utm_medium", src);
  if (day !== undefined) {
    redirectUrl.searchParams.set("day", String(day));
  }

  // Human browsers get an immediate 302 redirect back to the main site (ADR-0006)
  if (!isSocialCrawler(request.headers.get("user-agent"))) {
    const headers = new Headers({
      Location: redirectUrl.toString(),
      "Cache-Control": "no-store",
    });
    applyStandardHeaders(headers, { noindex: true });
    return new Response(null, { status: 302, headers });
  }

  // Social link crawlers receive sanitized dynamic OG metadata + noindex (ADR-0006)
  const palette = THEME_PALETTES[summary.theme];
  const goldSuffix = summary.isGolden ? " ✨ Golden Edition" : "";
  const demoPrefix = summary.isDemo ? "[Demo] " : "";
  const ogTitle = `${demoPrefix}${summary.recipientName}'s 24-Day Advent Calendar (${summary.wrappedCount}/24 Wrapped)${goldSuffix}`;

  const modeSentence =
    summary.mode === "friends"
      ? `Friends Fill Calendar • ${summary.wrappedCount} of 24 Gift Doors wrapped. Pick an empty door or unwrap Dec 1–24 surprises!`
      : summary.creatorName
        ? `Made by ${summary.creatorName} • ${summary.wrappedCount} of 24 Gift Doors wrapped for Dec 1–24.`
        : `Custom 24-Day Advent Calendar • ${summary.wrappedCount} of 24 Gift Doors wrapped for Dec 1–24.`;

  const ogDescription = `${modeSentence} Theme: ${palette.fullName}. Free, zero sign-up on customadventcalendar.app.`;
  const ogImageUrl = `${publicOrigin}/og/${encodeURIComponent(summary.calendarCode)}`;
  const canonicalShortlink = `${publicOrigin}/s/${encodeURIComponent(summary.calendarCode)}`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(ogTitle)}</title>
  <meta name="description" content="${escapeHtml(ogDescription)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Custom Advent Calendar" />
  <meta property="og:url" content="${escapeHtml(canonicalShortlink)}" />
  <meta property="og:title" content="${escapeHtml(ogTitle)}" />
  <meta property="og:description" content="${escapeHtml(ogDescription)}" />
  <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${escapeHtml(`${summary.recipientName}'s 24-Day Advent Calendar (${summary.wrappedCount}/24 Wrapped)`)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(ogTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(ogDescription)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
</head>
<body>
  <main>
    <h1>${escapeHtml(ogTitle)}</h1>
    <p>${escapeHtml(ogDescription)}</p>
    <p><a href="${escapeHtml(redirectUrl.toString())}">Open Calendar on customadventcalendar.app</a></p>
  </main>
</body>
</html>`;

  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "public, max-age=180, s-maxage=300",
    Vary: "User-Agent",
  });
  applyStandardHeaders(headers, { noindex: true });
  return new Response(html, { status: 200, headers });
}
