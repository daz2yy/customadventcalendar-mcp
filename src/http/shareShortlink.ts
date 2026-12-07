import { PublicCardSummary } from "../domain/calendarService.js";
import { THEME_PALETTES } from "../types.js";
import { applyStandardHeaders } from "./headers.js";

const CRAWLER_UA_RE =
  /twitterbot|facebookexternalhit|facebot|whatsapp|telegrambot|discordbot|slackbot|linkedinbot|imessage|applebot|pinterest|redditbot|threads|meta-externalagent|skypeuripreview|vkshare|embedly|snapchat|line-poker|quora link preview|outbrain/i;

const SAFE_UTM_MEDIUM_RE = /^[a-z0-9_-]{1,32}$/i;

export type ShareShortlinkLang = "en" | "es" | "pt" | "fr" | "de";

const ALLOWED_SHORTLINK_LANGS: ReadonlySet<string> = new Set<ShareShortlinkLang>([
  "en",
  "es",
  "pt",
  "fr",
  "de",
]);

export function isSocialCrawler(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return CRAWLER_UA_RE.test(userAgent);
}

export function sanitizeLangParam(raw: string | null): ShareShortlinkLang {
  if (!raw) return "en";
  const normalized = raw.trim().toLowerCase().split(/[-_]/)[0];
  if (normalized && ALLOWED_SHORTLINK_LANGS.has(normalized)) {
    return normalized as ShareShortlinkLang;
  }
  return "en";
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

interface LocalizedOgCopy {
  ogTitle: string;
  ogDescription: string;
  ogImageAlt: string;
  openLinkText: string;
}

function buildLocalizedOgCopy(
  lang: ShareShortlinkLang,
  summary: PublicCardSummary,
): LocalizedOgCopy {
  switch (lang) {
    case "fr": {
      const demoPrefix = summary.isDemo ? "[Démo] " : "";
      const goldSuffix = summary.isGolden ? " ✨ Édition Dorée" : "";
      const ogTitle = `${demoPrefix}Calendrier de l'Avent de ${summary.recipientName} (${summary.wrappedCount}/24 cases)${goldSuffix}`;
      const ogImageAlt = `Calendrier de l'Avent de ${summary.recipientName} (${summary.wrappedCount}/24 cases)`;
      const modeSentence =
        summary.mode === "friends"
          ? `Calendrier Mode Amis • ${summary.wrappedCount} sur 24 cases remplies. Choisis une case vide ou ouvre les surprises du 1er au 24 déc. !`
          : summary.creatorName
            ? `Créé par ${summary.creatorName} • ${summary.wrappedCount} sur 24 surprises prêtes du 1er au 24 déc.`
            : `Calendrier de l'Avent personnalisé • ${summary.wrappedCount} sur 24 surprises du 1er au 24 déc.`;
      return {
        ogTitle,
        ogDescription: `${modeSentence} Gratuit, sans inscription sur customadventcalendar.app/fr.`,
        ogImageAlt,
        openLinkText: "Ouvrir le calendrier sur customadventcalendar.app/fr",
      };
    }

    case "de": {
      const demoPrefix = summary.isDemo ? "[Demo] " : "";
      const goldSuffix = summary.isGolden ? " ✨ Gold-Edition" : "";
      const ogTitle = `${demoPrefix}Adventskalender für ${summary.recipientName} (${summary.wrappedCount}/24 Türchen)${goldSuffix}`;
      const ogImageAlt = `Adventskalender für ${summary.recipientName} (${summary.wrappedCount}/24 Türchen)`;
      const modeSentence =
        summary.mode === "friends"
          ? `Freunde-Adventskalender • ${summary.wrappedCount} von 24 Türchen gefüllt. Wähle ein freies Türchen oder öffne vom 1.–24. Dez.!`
          : summary.creatorName
            ? `Erstellt von ${summary.creatorName} • ${summary.wrappedCount} von 24 Überraschungen für den 1.–24. Dez.`
            : `Individueller 24-Türchen-Adventskalender • ${summary.wrappedCount} von 24 Türchen gefüllt (1.–24. Dez.).`;
      return {
        ogTitle,
        ogDescription: `${modeSentence} Kostenlos & ohne Anmeldung auf customadventcalendar.app/de.`,
        ogImageAlt,
        openLinkText: "Kalender auf customadventcalendar.app/de öffnen",
      };
    }

    case "es": {
      const demoPrefix = summary.isDemo ? "[Demo] " : "";
      const goldSuffix = summary.isGolden ? " ✨ Edición Dorada" : "";
      const ogTitle = `${demoPrefix}Calendario de Adviento de ${summary.recipientName} (${summary.wrappedCount}/24 puertas)${goldSuffix}`;
      const ogImageAlt = `Calendario de Adviento de ${summary.recipientName} (${summary.wrappedCount}/24 puertas)`;
      const modeSentence =
        summary.mode === "friends"
          ? `Modo Amigos • ${summary.wrappedCount} de 24 puertas envueltas. ¡Elige una puerta libre o abre sorpresas del 1 al 24 dic!`
          : summary.creatorName
            ? `Creado por ${summary.creatorName} • ${summary.wrappedCount} de 24 sorpresas del 1 al 24 dic.`
            : `Calendario de Adviento personalizado • ${summary.wrappedCount} de 24 puertas envueltas (1–24 dic).`;
      return {
        ogTitle,
        ogDescription: `${modeSentence} Gratis y sin registro en customadventcalendar.app/es.`,
        ogImageAlt,
        openLinkText: "Abrir calendario en customadventcalendar.app/es",
      };
    }

    case "pt": {
      const demoPrefix = summary.isDemo ? "[Demo] " : "";
      const goldSuffix = summary.isGolden ? " ✨ Edição Dourada" : "";
      const ogTitle = `${demoPrefix}Calendário do Advento de ${summary.recipientName} (${summary.wrappedCount}/24 portas)${goldSuffix}`;
      const ogImageAlt = `Calendário do Advento de ${summary.recipientName} (${summary.wrappedCount}/24 portas)`;
      const modeSentence =
        summary.mode === "friends"
          ? `Modo Amigos • ${summary.wrappedCount} de 24 portas preenchidas. Escolha um dia livre ou abra surpresas de 1 a 24 dez!`
          : summary.creatorName
            ? `Criado por ${summary.creatorName} • ${summary.wrappedCount} de 24 surpresas de 1 a 24 dez.`
            : `Calendário do Advento personalizado • ${summary.wrappedCount} de 24 portas preenchidas (1–24 dez).`;
      return {
        ogTitle,
        ogDescription: `${modeSentence} Grátis e sem cadastro em customadventcalendar.app/pt.`,
        ogImageAlt,
        openLinkText: "Abrir calendário em customadventcalendar.app/pt",
      };
    }

    case "en":
    default: {
      const palette = THEME_PALETTES[summary.theme];
      const goldSuffix = summary.isGolden ? " ✨ Golden Edition" : "";
      const demoPrefix = summary.isDemo ? "[Demo] " : "";
      const ogTitle = `${demoPrefix}${summary.recipientName}'s 24-Day Advent Calendar (${summary.wrappedCount}/24 Wrapped)${goldSuffix}`;
      const ogImageAlt = `${summary.recipientName}'s 24-Day Advent Calendar (${summary.wrappedCount}/24 Wrapped)`;
      const modeSentence =
        summary.mode === "friends"
          ? `Friends Fill Calendar • ${summary.wrappedCount} of 24 Gift Doors wrapped. Pick an empty door or unwrap Dec 1–24 surprises!`
          : summary.creatorName
            ? `Made by ${summary.creatorName} • ${summary.wrappedCount} of 24 Gift Doors wrapped for Dec 1–24.`
            : `Custom 24-Day Advent Calendar • ${summary.wrappedCount} of 24 Gift Doors wrapped for Dec 1–24.`;
      return {
        ogTitle,
        ogDescription: `${modeSentence} Theme: ${palette.fullName}. Free, zero sign-up on customadventcalendar.app.`,
        ogImageAlt,
        openLinkText: "Open Calendar on customadventcalendar.app",
      };
    }
  }
}

export function renderShareShortlinkResponse(
  request: Request,
  summary: PublicCardSummary,
  options: { publicOrigin: string; mainSiteOrigin: string },
): Response {
  const reqUrl = new URL(request.url);
  const src = sanitizeSrcParam(reqUrl.searchParams.get("src"));
  const day = sanitizeDayParam(reqUrl.searchParams.get("day"));
  const lang = sanitizeLangParam(reqUrl.searchParams.get("lang"));

  const mainSiteOrigin = options.mainSiteOrigin.replace(/\/+$/, "");
  const publicOrigin = options.publicOrigin.replace(/\/+$/, "");

  const redirectBase = lang === "en" ? `${mainSiteOrigin}/` : `${mainSiteOrigin}/${lang}`;
  const redirectUrl = new URL(redirectBase);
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
  const { ogTitle, ogDescription, ogImageAlt, openLinkText } = buildLocalizedOgCopy(lang, summary);
  const ogImageUrl = `${publicOrigin}/og/${encodeURIComponent(summary.calendarCode)}`;
  const canonicalShortlink =
    lang === "en"
      ? `${publicOrigin}/s/${encodeURIComponent(summary.calendarCode)}`
      : `${publicOrigin}/s/${encodeURIComponent(summary.calendarCode)}?lang=${lang}`;

  const html = `<!doctype html>
<html lang="${lang}">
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
  <meta property="og:image:alt" content="${escapeHtml(ogImageAlt)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(ogTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(ogDescription)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
</head>
<body>
  <main>
    <h1>${escapeHtml(ogTitle)}</h1>
    <p>${escapeHtml(ogDescription)}</p>
    <p><a href="${escapeHtml(redirectUrl.toString())}">${escapeHtml(openLinkText)}</a></p>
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
