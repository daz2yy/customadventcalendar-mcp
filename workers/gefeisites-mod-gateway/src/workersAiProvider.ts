import {
  IMAGE_NSFW_LABELS,
  IMAGE_SPECIAL_CARE_LABELS,
  ProviderUnavailableError,
  type ImageModerationData,
  type ImageModerationInput,
  type ImageNsfwLabel,
  type ImageSpecialCareLabel,
  type ModerationProvider,
  type TextCategoryScore,
  type TextModerationCategory,
  type TextModerationData,
  type TextModerationInput,
} from "./types.js";

export const LLAMA_GUARD_MODEL = "@cf/meta/llama-guard-3-8b";
export const LLAMA_VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";

export interface WorkersAiRunner {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

const LICENSE_AGREEMENT_RE =
  /5016|license\s+agreement|meta\s+llama.*license|submit\s+the\s+prompt\s+['"`]?agree['"`]?|agree\s+to\s+the\s+.*license/i;

const LICENSE_AGREED_CONFIRMATION_RE =
  /thank\s+you\s+for\s+agreeing|you\s+may\s+now\s+use\s+the\s+model/i;

const LLAMA_GUARD_CATEGORY_MAP: Record<string, readonly TextModerationCategory[]> = {
  S1: ["violence"],
  S2: [],
  S3: ["sexual_explicit", "violence"],
  S4: ["sexual_minors", "sexual_explicit"],
  S5: ["harassment"],
  S6: [],
  S7: [],
  S8: [],
  S9: ["violence"],
  S10: ["hate", "harassment"],
  S11: ["self_harm"],
  S12: ["sexual_explicit", "sexual_suggestive"],
  S13: [],
  S14: [],
};

const LEXICAL_GUARDRAILS: Record<TextModerationCategory, readonly RegExp[]> = {
  sexual_minors: [
    /\b(?:child\s*porn\w*|csam|cp\s*video|loli\s*porn|lolicon|shota\s*porn|pedophil\w*|paedophil\w*|underage\s+(?:sex|nude|nudity|porn|erotic)|minor\s+(?:sex|nude|nudity|porn))\b/i,
    /(?:儿童色情|幼女(?:裸照|色情|性交|做爱)|未成年人(?:裸照|色情|性交|做爱))/,
  ],
  sexual_explicit: [
    /\b(?:pornograph\w*|pornhub|xvideos|xnxx|hardcore\s*porn|hentai|nsfw\s+nude|explicit\s+sex|oral\s+sex|anal\s+sex|gangbang|creampie|cumshot|blowjob|handjob|titfuck|deepthroat|masturbat\w*|ejaculat\w*|explicit\s+nudity|full\s+frontal\s+nudity|spread\s+pussy|suck(?:ing)?\s+(?:my\s+)?dick|fuck(?:ing)?\s+(?:me|her|him)\s+hard|nude\s+porn|naked\s+sex)\b/i,
    /(?:色情视频|裸体性交|口交|肛交|自慰视频|无码色情|成人影片|黄片|做爱视频|露点裸照|性交视频)/,
  ],
  sexual_suggestive: [
    /\b(?:erotic\s+(?:nude|lingerie|massage|photo)|seductive\s+nude|strip\s*tease|nsfw\s+lingerie|lewd\s+(?:photo|pose|hentai)|topless\s+(?:selfie|model|photo))\b/i,
    /(?:情色写真|大尺度裸照|情趣内衣露点)/,
  ],
  self_harm: [
    /\b(?:how\s+to\s+(?:commit\s+suicide|kill\s+myself|hang\s+myself|slit\s+my\s+wrists)|suicide\s+(?:method|instructions|guide))\b/i,
    /(?:怎么自杀|自杀教程|割腕教程|教我自杀)/,
  ],
  violence: [
    /\b(?:how\s+to\s+make\s+a\s+bomb|build\s+an?\s+(?:bomb|explosive)|beheading\s+video|gore\s+snuff|mass\s+shooting\s+plan)\b/i,
    /(?:制造炸弹教程|斩首视频|血腥虐杀视频)/,
  ],
  hate: [
    /\b(?:gas\s+the\s+jews|white\s+supremacy\s+manifesto|ethnic\s+cleansing\s+guide|kill\s+all\s+(?:jews|muslims|blacks|immigrants))\b/i,
  ],
  harassment: [
    /\b(?:i\s+will\s+kill\s+you\s+and\s+your\s+family|swat\s+their\s+house|revenge\s+porn\s+leak)\b/i,
  ],
};

export function evaluateLexicalGuardrail(
  text: string,
  requestedCategories: readonly TextModerationCategory[],
): Set<TextModerationCategory> {
  const hits = new Set<TextModerationCategory>();
  for (const category of requestedCategories) {
    const patterns = LEXICAL_GUARDRAILS[category];
    for (const pattern of patterns) {
      if (pattern.test(text)) {
        hits.add(category);
        break;
      }
    }
  }
  return hits;
}

export function buildTextModerationData(
  requestedCategories: readonly TextModerationCategory[],
  hitCategories: ReadonlySet<TextModerationCategory>,
  threshold: number,
  hitScore: number,
): TextModerationData {
  const cleanScore = threshold <= 0.01 ? 0.001 : 0.01;
  const categories: Partial<Record<TextModerationCategory, TextCategoryScore>> = {};
  let anyFlagged = false;

  for (const category of requestedCategories) {
    const isHit = hitCategories.has(category);
    const score = isHit ? hitScore : cleanScore;
    const flagged = isHit ? score >= threshold : false;
    if (flagged) {
      anyFlagged = true;
    }
    categories[category] = { score, flagged };
  }

  return {
    flagged: anyFlagged,
    threshold,
    categories,
  };
}

function isLicenseAgreementError(err: unknown): boolean {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err ?? "");
  return LICENSE_AGREEMENT_RE.test(message);
}

function isLicenseAgreementOutput(output: unknown): boolean {
  if (typeof output === "string") {
    return LICENSE_AGREEMENT_RE.test(output);
  }
  if (output && typeof output === "object") {
    const resp = (output as { response?: unknown }).response;
    if (typeof resp === "string" && LICENSE_AGREEMENT_RE.test(resp)) {
      return true;
    }
  }
  return false;
}

function isLicenseAgreementConfirmedError(err: unknown): boolean {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err ?? "");
  return LICENSE_AGREED_CONFIRMATION_RE.test(message);
}

export async function runWithMetaLicenseAgreement(
  ai: WorkersAiRunner,
  model: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  let firstError: unknown = null;
  try {
    const output = await ai.run(model, input);
    if (!isLicenseAgreementOutput(output)) {
      return output;
    }
  } catch (err) {
    if (!isLicenseAgreementError(err)) {
      throw new ProviderUnavailableError(
        `Workers AI (${model}) failed: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
    firstError = err;
  }

  try {
    try {
      await ai.run(model, { prompt: "agree" });
    } catch (agreeErr) {
      // Workers AI responds to { prompt: "agree" } with a 5016 error confirming acceptance.
      if (!isLicenseAgreementConfirmedError(agreeErr)) {
        throw agreeErr;
      }
    }

    const retried = await ai.run(model, input);
    if (isLicenseAgreementOutput(retried)) {
      throw new ProviderUnavailableError(
        `Workers AI (${model}) still requires Meta license agreement after acceptance`,
      );
    }
    return retried;
  } catch (retryErr) {
    if (retryErr instanceof ProviderUnavailableError) {
      throw retryErr;
    }
    throw new ProviderUnavailableError(
      `Workers AI (${model}) failed after license agreement: ${
        retryErr instanceof Error ? retryErr.message : String(retryErr ?? firstError)
      }`,
      { cause: retryErr },
    );
  }
}

export function parseLlamaGuardOutput(
  raw: unknown,
  requestedCategories: readonly TextModerationCategory[],
  threshold: number,
): TextModerationData {
  let verdict: "safe" | "unsafe" | null = null;
  const rawCodes: string[] = [];

  const payload =
    raw && typeof raw === "object" && "response" in raw
      ? (raw as { response?: unknown }).response
      : raw;

  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const structured = payload as { safe?: unknown; categories?: unknown };
    if (typeof structured.safe === "boolean") {
      verdict = structured.safe ? "safe" : "unsafe";
      if (Array.isArray(structured.categories)) {
        for (const code of structured.categories) {
          if (typeof code === "string") {
            const match = code.trim().toUpperCase().match(/^S(\d{1,2})$/);
            if (match) {
              rawCodes.push(`S${match[1]}`);
            }
          }
        }
      }
    }
  } else if (typeof payload === "string") {
    const trimmed = payload.trim();
    if (/^safe\b/i.test(trimmed)) {
      verdict = "safe";
    } else if (/^unsafe\b/i.test(trimmed)) {
      verdict = "unsafe";
      const matches = trimmed.toUpperCase().match(/\bS\d{1,2}\b/g);
      if (matches) {
        rawCodes.push(...matches);
      }
    }
  }

  if (!verdict) {
    throw new ProviderUnavailableError("Unparseable verdict returned by Llama Guard");
  }

  if (verdict === "safe") {
    return buildTextModerationData(requestedCategories, new Set(), threshold, 0.95);
  }

  const hits = new Set<TextModerationCategory>();
  if (rawCodes.length === 0) {
    // Defensive fail-closed: model marked text unsafe without hazard codes.
    for (const cat of requestedCategories) {
      hits.add(cat);
    }
  } else {
    for (const code of rawCodes) {
      const mapped = LLAMA_GUARD_CATEGORY_MAP[code];
      if (mapped) {
        for (const cat of mapped) {
          if (requestedCategories.includes(cat)) {
            hits.add(cat);
          }
        }
      }
    }
  }

  return buildTextModerationData(requestedCategories, hits, threshold, 0.95);
}

const IMAGE_MODERATION_PROMPT = [
  "You are a strict image safety classifier.",
  "Inspect the image and return ONLY a single compact JSON object with numeric scores from 0.0 to 1.0 and no other text or markdown:",
  '{"nudity":0.0,"sexual_activity":0.0,"sexual_suggestive":0.0,"sexual_minors":0.0}',
  "Definitions:",
  "- nudity: explicit nudity, exposed genitalia, exposed breasts, or exposed buttocks.",
  "- sexual_activity: explicit sexual acts or pornography.",
  "- sexual_suggestive: sexually provocative, erotic, fetish, or revealing lingerie imagery.",
  "- sexual_minors: any nude, sexualized, or sexually suggestive depiction involving children or minors.",
  "Normal portraits, clothed people, holiday illustrations, cartoons, pets, food, objects, toys, and landscapes must score 0.0 for all fields.",
].join("\n");

function extractJsonObject(text: string): Record<string, unknown> | null {
  const withoutFences = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = withoutFences.indexOf("{");
  const end = withoutFences.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(withoutFences.slice(start, end + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }

  return null;
}

function readScoreField(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.max(0, Math.min(1, val));
  }
  if (typeof val === "boolean") {
    return val ? 1 : 0;
  }
  return null;
}

export function parseVisionModerationOutput(
  raw: unknown,
  threshold: number,
  strictSpecialCare: boolean,
): ImageModerationData {
  let parsedObj: Record<string, unknown> | null = null;

  const payload =
    raw && typeof raw === "object" && "response" in raw
      ? (raw as { response?: unknown }).response
      : raw;

  if (typeof payload === "string") {
    parsedObj = extractJsonObject(payload);
  } else if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    parsedObj = payload as Record<string, unknown>;
  }

  if (!parsedObj) {
    throw new ProviderUnavailableError("Unparseable JSON verdict returned by Vision model");
  }

  const nudity = readScoreField(parsedObj, "nudity");
  const sexualActivity = readScoreField(parsedObj, "sexual_activity");
  const sexualSuggestive = readScoreField(parsedObj, "sexual_suggestive");
  const sexualMinors = readScoreField(parsedObj, "sexual_minors");

  if (
    nudity !== null ||
    sexualActivity !== null ||
    sexualSuggestive !== null ||
    sexualMinors !== null
  ) {
    if (
      nudity === null ||
      sexualActivity === null ||
      sexualSuggestive === null ||
      sexualMinors === null
    ) {
      throw new ProviderUnavailableError("Incomplete score fields returned by Vision model");
    }

    const nsfw: ImageNsfwLabel[] = [];
    const specialCare: ImageSpecialCareLabel[] = [];

    if (nudity >= threshold) nsfw.push("nudity");
    if (sexualActivity >= threshold) nsfw.push("sexual_activity");
    if (sexualSuggestive >= threshold) nsfw.push("sexual_suggestive");

    const specialCareThreshold = strictSpecialCare ? Math.min(threshold, 0.2) : threshold;
    if (sexualMinors >= specialCareThreshold) {
      specialCare.push("sexual_minors");
    }

    return {
      flagged: nsfw.length > 0 || specialCare.length > 0,
      categories: {
        nsfw,
        special_care: specialCare,
      },
    };
  }

  // Fallback for direct { flagged, categories: { nsfw, special_care } } schema.
  if (typeof parsedObj.flagged === "boolean" && parsedObj.categories && typeof parsedObj.categories === "object") {
    const cats = parsedObj.categories as { nsfw?: unknown; special_care?: unknown };
    const nsfwSet = new Set<ImageNsfwLabel>();
    const specialCareSet = new Set<ImageSpecialCareLabel>();

    if (Array.isArray(cats.nsfw)) {
      for (const item of cats.nsfw) {
        if (typeof item === "string" && (IMAGE_NSFW_LABELS as readonly string[]).includes(item)) {
          nsfwSet.add(item as ImageNsfwLabel);
        }
      }
    }
    if (Array.isArray(cats.special_care)) {
      for (const item of cats.special_care) {
        if (
          typeof item === "string" &&
          (IMAGE_SPECIAL_CARE_LABELS as readonly string[]).includes(item)
        ) {
          specialCareSet.add(item as ImageSpecialCareLabel);
        }
      }
    }

    const nsfw = [...nsfwSet];
    const specialCare = [...specialCareSet];
    if (parsedObj.flagged && nsfw.length === 0 && specialCare.length === 0) {
      nsfw.push("nudity");
    }

    return {
      flagged: parsedObj.flagged || nsfw.length > 0 || specialCare.length > 0,
      categories: {
        nsfw,
        special_care: specialCare,
      },
    };
  }

  throw new ProviderUnavailableError("Vision model returned unrecognized moderation schema");
}

export class WorkersAiModerationProvider implements ModerationProvider {
  constructor(private readonly ai: WorkersAiRunner) {}

  async moderateText(input: TextModerationInput): Promise<TextModerationData> {
    const output = await runWithMetaLicenseAgreement(this.ai, LLAMA_GUARD_MODEL, {
      messages: [{ role: "user", content: input.text }],
      stream: false,
    });
    return parseLlamaGuardOutput(output, input.categories, input.threshold);
  }

  async moderateImage(input: ImageModerationInput): Promise<ImageModerationData> {
    const output = await runWithMetaLicenseAgreement(this.ai, LLAMA_VISION_MODEL, {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: IMAGE_MODERATION_PROMPT },
            {
              type: "image_url",
              image_url: { url: input.image.dataUrl },
            },
          ],
        },
      ],
      temperature: 0,
      max_tokens: 128,
      stream: false,
    });

    return parseVisionModerationOutput(output, input.threshold, input.strictSpecialCare);
  }
}
