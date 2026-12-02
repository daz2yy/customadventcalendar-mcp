import {
  DomainError,
  SHARE_INTENTS,
  SOCIAL_PLATFORMS,
  SUPPORTED_LANGUAGES,
  ShareIntent,
  SocialPlatform,
  SupportedLanguage,
} from "../types.js";

export function validateSocialPlatform(value: unknown): SocialPlatform {
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if ((SOCIAL_PLATFORMS as readonly string[]).includes(lower)) {
      return lower as SocialPlatform;
    }
  }
  throw new DomainError(
    "INVALID_INPUT",
    `platform must be one of: ${SOCIAL_PLATFORMS.join(", ")}.`,
    400,
  );
}

export function validateShareIntent(value: unknown): ShareIntent {
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if ((SHARE_INTENTS as readonly string[]).includes(lower)) {
      return lower as ShareIntent;
    }
  }
  throw new DomainError(
    "INVALID_INPUT",
    `intent must be one of: ${SHARE_INTENTS.join(", ")}.`,
    400,
  );
}

export function validateLanguage(value: unknown): SupportedLanguage {
  if (value === undefined || value === null || value === "") {
    return "en";
  }
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase().slice(0, 2);
    if ((SUPPORTED_LANGUAGES as readonly string[]).includes(lower)) {
      return lower as SupportedLanguage;
    }
  }
  throw new DomainError(
    "INVALID_INPUT",
    `language must be one of: ${SUPPORTED_LANGUAGES.join(", ")}.`,
    400,
  );
}

export interface BuildSharePackInput {
  calendarCode: string;
  isDemo: boolean;
  recipientName: string;
  creatorName?: string;
  mode: "friends" | "solo";
  wrappedCount: number;
  isGolden: boolean;
  platform: SocialPlatform;
  intent: ShareIntent;
  language: SupportedLanguage;
  day?: number;
  publicOrigin: string;
  mainSiteOrigin: string;
  unlockedQuote?: {
    day: number;
    sender: string;
    message: string;
  };
}

export interface SharePack {
  calendarCode: string;
  isDemo: boolean;
  platform: SocialPlatform;
  intent: ShareIntent;
  language: SupportedLanguage;
  sharingMode: "prefilled_intent_url" | "copy_and_visual_card";
  shareUrl: string;
  ogImageUrl: string;
  directWebUrl: string;
  prefilledPostUrl: string | null;
  draftCopy: string;
  sanitizedCopy: string;
  hashtags: string[];
  quoteIncluded: boolean;
  privacyNotice: string;
  visualCardTips: {
    storyPng: string;
    keepsakePng: string;
  };
}

const HASHTAGS_BY_LANG: Record<SupportedLanguage, string[]> = {
  en: ["#AdventCalendar", "#CustomAdventCalendar", "#ChristmasCountdown"],
  es: ["#CalendarioDeAdviento", "#CustomAdventCalendar", "#Navidad"],
  pt: ["#CalendarioDoAdvento", "#CustomAdventCalendar", "#Natal"],
  fr: ["#CalendrierDeLAvent", "#CustomAdventCalendar", "#Noel"],
  de: ["#Adventskalender", "#CustomAdventCalendar", "#Weihnachten"],
  zh: ["#圣诞降临日历", "#CustomAdventCalendar", "#圣诞倒计时"],
};

function buildLocalizedSanitizedCopy(input: BuildSharePackInput): {
  copy: string;
  title: string;
} {
  const name = input.recipientName;
  const progress = `${input.wrappedCount}/24`;
  const dayLabel = input.day ? `Day ${input.day}` : "today's Gift Door";
  const goldTag = input.isGolden ? " ✨ Golden Edition" : "";

  switch (input.language) {
    case "es": {
      if (input.intent === "invite_friends") {
        return {
          title: `Llena una puerta del Calendario de Adviento de ${name} (${progress})`,
          copy: `¡Ayuda a llenar el Calendario de Adviento de 24 días de ${name}! (${progress} envueltos${goldTag}). Elige una puerta vacía y deja una nota secreta para diciembre:`,
        };
      }
      if (input.intent === "gift_recipient") {
        return {
          title: `Calendario de Adviento de 24 días para ${name}`,
          copy: `¡Sorpresa para ${name}! Tu Calendario de Adviento de 24 días ya está listo (${progress} puertas selladas${goldTag}). Abre una puerta cada día del 1 al 24 de diciembre:`,
        };
      }
      return {
        title: `Abrí una puerta en el Calendario de Adviento de ${name}`,
        copy: `Acabo de abrir la puerta ${input.day ?? ""} en el Calendario de Adviento de ${name} (${progress} envueltos${goldTag}). ¡Crea tu propio calendario gratis en 10 segundos!`,
      };
    }
    case "pt": {
      if (input.intent === "invite_friends") {
        return {
          title: `Preencha uma porta no Calendário do Advento de ${name} (${progress})`,
          copy: `Ajude a preencher o Calendário do Advento de 24 dias de ${name}! (${progress} embrulhados${goldTag}). Escolha uma porta vazia e deixe um bilhete secreto:`,
        };
      }
      if (input.intent === "gift_recipient") {
        return {
          title: `Calendário do Advento de 24 dias para ${name}`,
          copy: `Surpresa para ${name}! Seu Calendário do Advento de 24 dias está pronto (${progress} portas seladas${goldTag}). Abra uma surpresa por dia de 1 a 24 de dezembro:`,
        };
      }
      return {
        title: `Abri uma porta no Calendário do Advento de ${name}`,
        copy: `Acabei de abrir a porta ${input.day ?? ""} no Calendário do Advento de ${name} (${progress} embrulhados${goldTag}). Crie o seu grátis em 10 segundos:`,
      };
    }
    case "fr": {
      if (input.intent === "invite_friends") {
        return {
          title: `Remplissez une case du Calendrier de l'Avent de ${name} (${progress})`,
          copy: `Aidez à remplir le Calendrier de l'Avent de ${name} ! (${progress} cadeaux scellés${goldTag}). Choisissez une case vide et glissez un mot secret pour décembre :`,
        };
      }
      if (input.intent === "gift_recipient") {
        return {
          title: `Calendrier de l'Avent 24 jours pour ${name}`,
          copy: `Surprise pour ${name} ! Ton Calendrier de l'Avent 24 jours est prêt (${progress} cases scellées${goldTag}). Ouvre une case chaque jour du 1er au 24 décembre :`,
        };
      }
      return {
        title: `Case ouverte dans le Calendrier de l'Avent de ${name}`,
        copy: `Je viens d'ouvrir la case ${input.day ?? ""} du Calendrier de l'Avent de ${name} (${progress} scellées${goldTag}). Crée le tien gratuitement en 10 secondes :`,
      };
    }
    case "de": {
      if (input.intent === "invite_friends") {
        return {
          title: `Fülle ein Türchen für ${name}s Adventskalender (${progress})`,
          copy: `Hilf mit, ${name}s 24-Tage-Adventskalender zu füllen! (${progress} verpackt${goldTag}). Wähle ein freies Türchen und versiegle eine geheime Nachricht:`,
        };
      }
      if (input.intent === "gift_recipient") {
        return {
          title: `24-Tage-Adventskalender für ${name}`,
          copy: `Überraschung für ${name}! Dein 24-Tage-Adventskalender ist bereit (${progress} Türchen gefüllt${goldTag}). Öffne vom 1.–24. Dezember täglich ein Türchen:`,
        };
      }
      return {
        title: `Türchen geöffnet in ${name}s Adventskalender`,
        copy: `Ich habe gerade Türchen ${input.day ?? ""} in ${name}s Adventskalender geöffnet (${progress} verpackt${goldTag}). Erstelle deinen eigenen kostenlos in 10 Sekunden:`,
      };
    }
    case "zh": {
      if (input.intent === "invite_friends") {
        return {
          title: `快来帮 ${name} 塞满 24 天圣诞降临日历（已封存 ${progress}）`,
          copy: `快来帮 ${name} 的 24 天圣诞降临日历塞一份小惊喜！（已封存 ${progress}${goldTag}）免注册，挑一扇空门写下你的秘密祝福，12月1日–24日逐日拆开：`,
        };
      }
      if (input.intent === "gift_recipient") {
        return {
          title: `送给 ${name} 的 24 天专属圣诞降临日历`,
          copy: `送给 ${name} 的圣诞惊喜！你的 24 天降临日历已准备好（已封存 ${progress}${goldTag}），12月1日到24日每天拆开一扇专属礼物门：`,
        };
      }
      return {
        title: `拆开了 ${name} 圣诞降临日历的第 ${input.day ?? ""} 扇门`,
        copy: `刚拆开了 ${name} 圣诞降临日历的${input.day ? `第 ${input.day} 扇门` : "今日礼物门"}（已封存 ${progress}${goldTag}）！免注册 10 秒创建你自己的 24 天降临日历：`,
      };
    }
    case "en":
    default: {
      if (input.intent === "invite_friends") {
        return {
          title: `Help fill ${name}'s 24-Day Advent Calendar (${progress} Wrapped)`,
          copy: `Help fill ${name}'s 24-day Advent Calendar! (${progress} Gift Doors wrapped${goldTag}). Pick an empty door and seal a secret note for Dec 1–24—no sign-up needed:`,
        };
      }
      if (input.intent === "gift_recipient") {
        return {
          title: `${name}'s Custom 24-Day Advent Calendar (${progress} Wrapped)`,
          copy: `A 24-day Advent Calendar is waiting for ${name}! (${progress} Gift Doors wrapped${goldTag}). Unwrap one surprise every day from Dec 1–24:`,
        };
      }
      return {
        title: `Just unwrapped ${dayLabel} on ${name}'s Advent Calendar!`,
        copy: `Just unwrapped ${dayLabel} on ${name}'s 24-day Advent Calendar (${progress} wrapped${goldTag})! Make your own free custom Advent calendar in 10 seconds:`,
      };
    }
  }
}

export function buildSharePack(input: BuildSharePackInput): SharePack {
  const publicOrigin = input.publicOrigin.replace(/\/+$/, "");
  const mainSiteOrigin = input.mainSiteOrigin.replace(/\/+$/, "");

  const shareUrlObj = new URL(`${publicOrigin}/s/${encodeURIComponent(input.calendarCode)}`);
  shareUrlObj.searchParams.set("src", input.platform);
  if (input.day !== undefined) {
    shareUrlObj.searchParams.set("day", String(input.day));
  }
  const shareUrl = shareUrlObj.toString();

  const ogImageUrl = `${publicOrigin}/og/${encodeURIComponent(input.calendarCode)}`;

  const directWebUrlObj = new URL(`${mainSiteOrigin}/`);
  directWebUrlObj.searchParams.set("c", input.calendarCode);
  directWebUrlObj.searchParams.set("utm_source", "mcp");
  directWebUrlObj.searchParams.set("utm_medium", `share_pack_${input.platform}`);
  if (input.day !== undefined) {
    directWebUrlObj.searchParams.set("day", String(input.day));
  }
  const directWebUrl = directWebUrlObj.toString();

  const hashtags = HASHTAGS_BY_LANG[input.language];
  const { copy: sanitizedCopy, title: sanitizedTitle } = buildLocalizedSanitizedCopy(input);
  const hashtagLine = hashtags.join(" ");

  let draftCopy = `${sanitizedCopy} ${hashtagLine}`.trim();
  let quoteIncluded = false;
  let privacyNotice =
    "Sanitized by default: no private Gift Door text is included in the draft caption, share URL, or OG preview card.";

  if (input.unlockedQuote) {
    const excerpt =
      input.unlockedQuote.message.length > 140
        ? `${input.unlockedQuote.message.slice(0, 137)}...`
        : input.unlockedQuote.message;
    draftCopy = `${sanitizedCopy}\n\n"Day ${input.unlockedQuote.day} (${input.unlockedQuote.sender}): ${excerpt}"\n\n${hashtagLine}`;
    quoteIncluded = true;
    privacyNotice =
      "Unlocked quote included in draftCopy only at your explicit request. Private gift text is NEVER embedded in shareUrl, prefilledPostUrl, or ogImageUrl—review before posting.";
  }

  // Strictly sanitized URL intent generation (ADR-0006): never put private gift text into URL parameters
  const sanitizedWithTags = `${sanitizedCopy} ${hashtagLine}`.trim();
  let prefilledPostUrl: string | null = null;
  let sharingMode: "prefilled_intent_url" | "copy_and_visual_card" = "prefilled_intent_url";

  switch (input.platform) {
    case "x": {
      const u = new URL("https://twitter.com/intent/tweet");
      u.searchParams.set("text", sanitizedWithTags);
      u.searchParams.set("url", shareUrl);
      prefilledPostUrl = u.toString();
      break;
    }
    case "whatsapp": {
      const u = new URL("https://wa.me/");
      u.searchParams.set("text", `${sanitizedCopy} ${shareUrl}`);
      prefilledPostUrl = u.toString();
      break;
    }
    case "telegram": {
      const u = new URL("https://t.me/share/url");
      u.searchParams.set("url", shareUrl);
      u.searchParams.set("text", sanitizedCopy);
      prefilledPostUrl = u.toString();
      break;
    }
    case "threads": {
      const u = new URL("https://www.threads.net/intent/post");
      u.searchParams.set("text", `${sanitizedWithTags} ${shareUrl}`);
      prefilledPostUrl = u.toString();
      break;
    }
    case "reddit": {
      const u = new URL("https://www.reddit.com/submit");
      u.searchParams.set("url", shareUrl);
      u.searchParams.set("title", sanitizedTitle);
      prefilledPostUrl = u.toString();
      break;
    }
    case "facebook": {
      const u = new URL("https://www.facebook.com/sharer/sharer.php");
      u.searchParams.set("u", shareUrl);
      u.searchParams.set("quote", sanitizedCopy);
      prefilledPostUrl = u.toString();
      break;
    }
    case "instagram":
    case "tiktok": {
      prefilledPostUrl = null;
      sharingMode = "copy_and_visual_card";
      break;
    }
  }

  return {
    calendarCode: input.calendarCode,
    isDemo: input.isDemo,
    platform: input.platform,
    intent: input.intent,
    language: input.language,
    sharingMode,
    shareUrl,
    ogImageUrl,
    directWebUrl,
    prefilledPostUrl,
    draftCopy,
    sanitizedCopy,
    hashtags,
    quoteIncluded,
    privacyNotice,
    visualCardTips: {
      storyPng: `Open ${directWebUrl} to export a 1080×1920 vertical Story PNG ready for Instagram Stories, TikTok, or WhatsApp Status.`,
      keepsakePng: `Open ${directWebUrl} to export a 1080×1080 square Keepsake PNG for any unlocked Gift Door.`,
    },
  };
}
