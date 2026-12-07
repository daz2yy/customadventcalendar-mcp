import { describe, expect, it } from "vitest";
import { sanitizeLangParam } from "../src/http/shareShortlink.js";
import { DEMO_CALENDAR_CODE } from "../src/types.js";
import { createTestHarness } from "./helpers.js";

const HUMAN_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
const WHATSAPP_UA = "WhatsApp/2.23.20.0";

describe("Share Shortlink i18n (/s/{code}?lang=...)", () => {
  it("sanitizes lang query param strictly to en|es|pt|fr|de and falls back safely to en", () => {
    expect(sanitizeLangParam(null)).toBe("en");
    expect(sanitizeLangParam("")).toBe("en");
    expect(sanitizeLangParam("   ")).toBe("en");

    expect(sanitizeLangParam("en")).toBe("en");
    expect(sanitizeLangParam("es")).toBe("es");
    expect(sanitizeLangParam("pt")).toBe("pt");
    expect(sanitizeLangParam("fr")).toBe("fr");
    expect(sanitizeLangParam("de")).toBe("de");

    expect(sanitizeLangParam("FR")).toBe("fr");
    expect(sanitizeLangParam("fr-FR")).toBe("fr");
    expect(sanitizeLangParam("de_AT")).toBe("de");
    expect(sanitizeLangParam("es-419")).toBe("es");
    expect(sanitizeLangParam("pt-BR")).toBe("pt");
    expect(sanitizeLangParam("  EN-US  ")).toBe("en");

    // Unknown or malicious inputs must fall back to "en"
    expect(sanitizeLangParam("ru")).toBe("en");
    expect(sanitizeLangParam("zh")).toBe("en");
    expect(sanitizeLangParam("../fr")).toBe("en");
    expect(sanitizeLangParam("..%2Fadmin")).toBe("en");
    expect(sanitizeLangParam("fr/../../admin")).toBe("en");
    expect(sanitizeLangParam("<script>alert(1)</script>")).toBe("en");
  });

  it("redirects human browsers to localized site paths for es/pt/fr/de (preserving day) and falls back to / for en or invalid lang", async () => {
    const { app } = createTestHarness();

    const localizedCases: Array<{ queryLang: string; expectedPath: string }> = [
      { queryLang: "fr", expectedPath: "/fr" },
      { queryLang: "de", expectedPath: "/de" },
      { queryLang: "es", expectedPath: "/es" },
      { queryLang: "pt", expectedPath: "/pt" },
      { queryLang: "fr-FR", expectedPath: "/fr" },
    ];

    for (const { queryLang, expectedPath } of localizedCases) {
      const res = await app.fetch(
        new Request(
          `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=whatsapp&lang=${encodeURIComponent(queryLang)}&day=12`,
          { headers: { "user-agent": HUMAN_UA } },
        ),
      );
      expect(res.status).toBe(302);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("location")).toBe(
        `https://customadventcalendar.app${expectedPath}?c=${DEMO_CALENDAR_CODE}&utm_source=social_share&utm_medium=whatsapp&day=12`,
      );
    }

    // Without day param
    const frNoDay = await app.fetch(
      new Request(
        `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=whatsapp&lang=fr`,
        { headers: { "user-agent": HUMAN_UA } },
      ),
    );
    expect(frNoDay.status).toBe(302);
    expect(frNoDay.headers.get("location")).toBe(
      `https://customadventcalendar.app/fr?c=${DEMO_CALENDAR_CODE}&utm_source=social_share&utm_medium=whatsapp`,
    );

    // Fallback cases (en, missing, ru, ../admin) -> root "/"
    for (const query of ["", "&lang=en", "&lang=ru", "&lang=..%2Fadmin", "&lang=../fr"]) {
      const res = await app.fetch(
        new Request(
          `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=whatsapp${query}&day=12`,
          { headers: { "user-agent": HUMAN_UA } },
        ),
      );
      expect(res.status).toBe(302);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("location")).toBe(
        `https://customadventcalendar.app/?c=${DEMO_CALENDAR_CODE}&utm_source=social_share&utm_medium=whatsapp&day=12`,
      );
    }
  });

  it("serves localized dynamic OG HTML with locale-distinct og:url for WhatsApp crawler across all 5 locales", async () => {
    const { app } = createTestHarness();

    const cases = [
      {
        queryLang: "fr",
        htmlLang: "fr",
        ogUrl: `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?lang=fr`,
        ogTitle: "[Démo] Calendrier de l&#39;Avent de Clara (13/24 cases) ✨ Édition Dorée",
        ogDesc:
          "Calendrier Mode Amis • 13 sur 24 cases remplies. Choisis une case vide ou ouvre les surprises du 1er au 24 déc. ! Gratuit, sans inscription sur customadventcalendar.app/fr.",
        ogAlt: "Calendrier de l&#39;Avent de Clara (13/24 cases)",
        linkText: "Ouvrir le calendrier sur customadventcalendar.app/fr",
        linkHref: `https://customadventcalendar.app/fr?c=${DEMO_CALENDAR_CODE}&amp;utm_source=social_share&amp;utm_medium=whatsapp`,
      },
      {
        queryLang: "fr-FR",
        htmlLang: "fr",
        ogUrl: `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?lang=fr`,
        ogTitle: "[Démo] Calendrier de l&#39;Avent de Clara (13/24 cases) ✨ Édition Dorée",
        ogDesc:
          "Calendrier Mode Amis • 13 sur 24 cases remplies. Choisis une case vide ou ouvre les surprises du 1er au 24 déc. ! Gratuit, sans inscription sur customadventcalendar.app/fr.",
        ogAlt: "Calendrier de l&#39;Avent de Clara (13/24 cases)",
        linkText: "Ouvrir le calendrier sur customadventcalendar.app/fr",
        linkHref: `https://customadventcalendar.app/fr?c=${DEMO_CALENDAR_CODE}&amp;utm_source=social_share&amp;utm_medium=whatsapp`,
      },
      {
        queryLang: "de",
        htmlLang: "de",
        ogUrl: `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?lang=de`,
        ogTitle: "[Demo] Adventskalender für Clara (13/24 Türchen) ✨ Gold-Edition",
        ogDesc:
          "Freunde-Adventskalender • 13 von 24 Türchen gefüllt. Wähle ein freies Türchen oder öffne vom 1.–24. Dez.! Kostenlos &amp; ohne Anmeldung auf customadventcalendar.app/de.",
        ogAlt: "Adventskalender für Clara (13/24 Türchen)",
        linkText: "Kalender auf customadventcalendar.app/de öffnen",
        linkHref: `https://customadventcalendar.app/de?c=${DEMO_CALENDAR_CODE}&amp;utm_source=social_share&amp;utm_medium=whatsapp`,
      },
      {
        queryLang: "es",
        htmlLang: "es",
        ogUrl: `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?lang=es`,
        ogTitle: "[Demo] Calendario de Adviento de Clara (13/24 puertas) ✨ Edición Dorada",
        ogDesc:
          "Modo Amigos • 13 de 24 puertas envueltas. ¡Elige una puerta libre o abre sorpresas del 1 al 24 dic! Gratis y sin registro en customadventcalendar.app/es.",
        ogAlt: "Calendario de Adviento de Clara (13/24 puertas)",
        linkText: "Abrir calendario en customadventcalendar.app/es",
        linkHref: `https://customadventcalendar.app/es?c=${DEMO_CALENDAR_CODE}&amp;utm_source=social_share&amp;utm_medium=whatsapp`,
      },
      {
        queryLang: "pt",
        htmlLang: "pt",
        ogUrl: `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?lang=pt`,
        ogTitle: "[Demo] Calendário do Advento de Clara (13/24 portas) ✨ Edição Dourada",
        ogDesc:
          "Modo Amigos • 13 de 24 portas preenchidas. Escolha um dia livre ou abra surpresas de 1 a 24 dez! Grátis e sem cadastro em customadventcalendar.app/pt.",
        ogAlt: "Calendário do Advento de Clara (13/24 portas)",
        linkText: "Abrir calendário em customadventcalendar.app/pt",
        linkHref: `https://customadventcalendar.app/pt?c=${DEMO_CALENDAR_CODE}&amp;utm_source=social_share&amp;utm_medium=whatsapp`,
      },
      {
        queryLang: "en",
        htmlLang: "en",
        ogUrl: `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}`,
        ogTitle: "[Demo] Clara&#39;s 24-Day Advent Calendar (13/24 Wrapped) ✨ Golden Edition",
        ogDesc:
          "Friends Fill Calendar • 13 of 24 Gift Doors wrapped. Pick an empty door or unwrap Dec 1–24 surprises! Theme: Alpine Village. Free, zero sign-up on customadventcalendar.app.",
        ogAlt: "Clara&#39;s 24-Day Advent Calendar (13/24 Wrapped)",
        linkText: "Open Calendar on customadventcalendar.app",
        linkHref: `https://customadventcalendar.app/?c=${DEMO_CALENDAR_CODE}&amp;utm_source=social_share&amp;utm_medium=whatsapp`,
      },
      {
        queryLang: "ru",
        htmlLang: "en",
        ogUrl: `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}`,
        ogTitle: "[Demo] Clara&#39;s 24-Day Advent Calendar (13/24 Wrapped) ✨ Golden Edition",
        ogDesc:
          "Friends Fill Calendar • 13 of 24 Gift Doors wrapped. Pick an empty door or unwrap Dec 1–24 surprises! Theme: Alpine Village. Free, zero sign-up on customadventcalendar.app.",
        ogAlt: "Clara&#39;s 24-Day Advent Calendar (13/24 Wrapped)",
        linkText: "Open Calendar on customadventcalendar.app",
        linkHref: `https://customadventcalendar.app/?c=${DEMO_CALENDAR_CODE}&amp;utm_source=social_share&amp;utm_medium=whatsapp`,
      },
    ];

    for (const c of cases) {
      const res = await app.fetch(
        new Request(
          `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=whatsapp&lang=${encodeURIComponent(c.queryLang)}`,
          { headers: { "user-agent": WHATSAPP_UA } },
        ),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("vary")).toBe("User-Agent");

      const html = await res.text();
      expect(html).toContain(`<html lang="${c.htmlLang}">`);
      expect(html).toContain(`<meta property="og:url" content="${c.ogUrl}" />`);
      expect(html).toContain(`<meta property="og:title" content="${c.ogTitle}" />`);
      expect(html).toContain(`<meta property="og:description" content="${c.ogDesc}" />`);
      expect(html).toContain(`<meta property="og:image:alt" content="${c.ogAlt}" />`);
      expect(html).toContain(`<a href="${c.linkHref}">${c.linkText}</a>`);
      expect(html).not.toContain("cinnamon cocoa");
      expect(html).not.toContain("movie marathon");
    }
  });

  it("renders localized solo-mode OG descriptions (with and without creatorName) across all 5 locales", async () => {
    const { app, store } = createTestHarness();

    store.seedCalendar(
      {
        calendarCode: "solowith01",
        isDemo: false,
        mode: "solo",
        recipientName: "Léa",
        creatorName: "Lucas",
        theme: "nordic-forest",
        locale: "fr",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [{ day: 1, bodyId: "b1", sender: "Lucas", anonymous: false, sticker: "star" }],
          2: [{ day: 2, bodyId: "b2", sender: "Lucas", anonymous: false, sticker: "cocoa" }],
        },
      },
      { b1: "SECRET_BODY_1", b2: "SECRET_BODY_2" },
    );

    store.seedCalendar(
      {
        calendarCode: "solonone02",
        isDemo: false,
        mode: "solo",
        recipientName: "Max",
        theme: "royal-starlight",
        locale: "de",
        seasonYear: 2026,
        isGolden: false,
        doorsByDay: {
          1: [{ day: 1, bodyId: "b3", sender: "Secret", anonymous: true, sticker: "gift" }],
        },
      },
      { b3: "SECRET_BODY_3" },
    );

    const withCreatorExpectations: Record<string, string> = {
      en: "Made by Lucas • 2 of 24 Gift Doors wrapped for Dec 1–24. Theme: Nordic Forest. Free, zero sign-up on customadventcalendar.app.",
      fr: "Créé par Lucas • 2 sur 24 surprises prêtes du 1er au 24 déc. Gratuit, sans inscription sur customadventcalendar.app/fr.",
      de: "Erstellt von Lucas • 2 von 24 Überraschungen für den 1.–24. Dez. Kostenlos &amp; ohne Anmeldung auf customadventcalendar.app/de.",
      es: "Creado por Lucas • 2 de 24 sorpresas del 1 al 24 dic. Gratis y sin registro en customadventcalendar.app/es.",
      pt: "Criado por Lucas • 2 de 24 surpresas de 1 a 24 dez. Grátis e sem cadastro em customadventcalendar.app/pt.",
    };

    for (const [lang, expectedDesc] of Object.entries(withCreatorExpectations)) {
      const res = await app.fetch(
        new Request(`https://mcp.customadventcalendar.app/s/solowith01?lang=${lang}`, {
          headers: { "user-agent": WHATSAPP_UA },
        }),
      );
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`<meta property="og:description" content="${expectedDesc}" />`);
      expect(html).not.toContain("SECRET_BODY_1");
      expect(html).not.toContain("SECRET_BODY_2");
    }

    const withoutCreatorExpectations: Record<string, string> = {
      en: "Custom 24-Day Advent Calendar • 1 of 24 Gift Doors wrapped for Dec 1–24. Theme: Royal Starlight. Free, zero sign-up on customadventcalendar.app.",
      fr: "Calendrier de l&#39;Avent personnalisé • 1 sur 24 surprises du 1er au 24 déc. Gratuit, sans inscription sur customadventcalendar.app/fr.",
      de: "Individueller 24-Türchen-Adventskalender • 1 von 24 Türchen gefüllt (1.–24. Dez.). Kostenlos &amp; ohne Anmeldung auf customadventcalendar.app/de.",
      es: "Calendario de Adviento personalizado • 1 de 24 puertas envueltas (1–24 dic). Gratis y sin registro en customadventcalendar.app/es.",
      pt: "Calendário do Advento personalizado • 1 de 24 portas preenchidas (1–24 dez). Grátis e sem cadastro em customadventcalendar.app/pt.",
    };

    for (const [lang, expectedDesc] of Object.entries(withoutCreatorExpectations)) {
      const res = await app.fetch(
        new Request(`https://mcp.customadventcalendar.app/s/solonone02?lang=${lang}`, {
          headers: { "user-agent": WHATSAPP_UA },
        }),
      );
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`<meta property="og:description" content="${expectedDesc}" />`);
      expect(html).not.toContain("SECRET_BODY_3");
    }
  });

  it("supports HEAD requests for both human redirects and crawler localized OG responses", async () => {
    const { app } = createTestHarness();

    const headHuman = await app.fetch(
      new Request(
        `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=whatsapp&lang=fr&day=5`,
        { method: "HEAD", headers: { "user-agent": HUMAN_UA } },
      ),
    );
    expect(headHuman.status).toBe(302);
    expect(headHuman.headers.get("location")).toBe(
      `https://customadventcalendar.app/fr?c=${DEMO_CALENDAR_CODE}&utm_source=social_share&utm_medium=whatsapp&day=5`,
    );
    expect(headHuman.headers.get("cache-control")).toBe("no-store");
    expect(headHuman.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await headHuman.text()).toBe("");

    const headCrawler = await app.fetch(
      new Request(
        `https://mcp.customadventcalendar.app/s/${DEMO_CALENDAR_CODE}?src=whatsapp&lang=de`,
        { method: "HEAD", headers: { "user-agent": WHATSAPP_UA } },
      ),
    );
    expect(headCrawler.status).toBe(200);
    expect(headCrawler.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(headCrawler.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(headCrawler.headers.get("vary")).toBe("User-Agent");
    expect(await headCrawler.text()).toBe("");
  });
});
