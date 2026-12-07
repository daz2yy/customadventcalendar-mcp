export const ALL_TEXT_CATEGORIES = [
  "sexual_explicit",
  "sexual_suggestive",
  "sexual_minors",
  "violence",
  "hate",
  "harassment",
  "self_harm",
] as const;

export type TextModerationCategory = (typeof ALL_TEXT_CATEGORIES)[number];

export const IMAGE_NSFW_LABELS = [
  "nudity",
  "sexual_activity",
  "sexual_suggestive",
] as const;

export type ImageNsfwLabel = (typeof IMAGE_NSFW_LABELS)[number];

export const IMAGE_SPECIAL_CARE_LABELS = ["sexual_minors"] as const;

export type ImageSpecialCareLabel = (typeof IMAGE_SPECIAL_CARE_LABELS)[number];

export interface TextCategoryScore {
  score: number;
  flagged: boolean;
}

export interface TextModerationData {
  flagged: boolean;
  threshold: number;
  categories: Partial<Record<TextModerationCategory, TextCategoryScore>>;
}

export interface ImageModerationData {
  flagged: boolean;
  categories: {
    nsfw: ImageNsfwLabel[];
    special_care: ImageSpecialCareLabel[];
  };
}

export interface InferenceError {
  code: string;
  message: string;
}

export interface TextInferenceRecord {
  id: string;
  object: "inference";
  model: "text-nsfw-filter";
  endpoint: "text-moderation";
  provider: "seeapi";
  status: "succeeded" | "failed";
  result: { type: "json"; data: TextModerationData } | null;
  error: InferenceError | null;
}

export interface ImageInferenceRecord {
  id: string;
  object: "inference";
  model: "nsfw-filter-2";
  endpoint: "image-moderation";
  provider: "seeapi";
  status: "succeeded" | "failed";
  consumed_credits: number;
  result: { type: "json"; data: ImageModerationData } | null;
  error: InferenceError | null;
}

export type InferenceRecord = TextInferenceRecord | ImageInferenceRecord;

export interface LoadedImage {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg";
  base64: string;
  dataUrl: string;
}

export interface TextModerationInput {
  text: string;
  threshold: number;
  categories: TextModerationCategory[];
}

export interface ImageModerationInput {
  image: LoadedImage;
  threshold: number;
  strictSpecialCare: boolean;
}

export interface ModerationProvider {
  moderateText(input: TextModerationInput): Promise<TextModerationData>;
  moderateImage(input: ImageModerationInput): Promise<ImageModerationData>;
}

export class ProviderUnavailableError extends Error {
  readonly code = "PROVIDER_UNAVAILABLE";

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProviderUnavailableError";
  }
}

export class BoundedLruCache<T> {
  private readonly store = new Map<string, T>();

  constructor(private readonly maxEntries: number) {
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
      throw new RangeError("maxEntries must be a positive integer");
    }
  }

  get(key: string): T | undefined {
    const existing = this.store.get(key);
    if (existing === undefined) {
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, existing);
    return existing;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, value);
  }

  get size(): number {
    return this.store.size;
  }
}
