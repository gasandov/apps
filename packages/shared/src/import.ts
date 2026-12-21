import type { UnitCode } from './units';

/** Shapes of the recipe import reply, shared by the API (apps/recipes-api) and the app. */

export interface DraftIngredient {
  readonly quantity: number | null;
  readonly unit: UnitCode | null;
  readonly name: string;
  readonly note: string;
}

export interface RecipeImportDraft {
  readonly title: string;
  readonly servings: number | null;
  readonly prepMinutes: number | null;
  readonly cookMinutes: number | null;
  readonly ingredients: readonly DraftIngredient[];
  readonly steps: readonly string[];
  /** Tips and remarks from the post that are not steps. */
  readonly notes: string;
}

export const MISSING_FIELDS = ['title', 'servings', 'ingredients', 'steps'] as const;
export type MissingField = (typeof MISSING_FIELDS)[number];

/** complete: nothing missing. partial: a draft with gaps. none: no recipe found, draft is null. */
export type ImportReply =
  | { readonly status: 'complete'; readonly draft: RecipeImportDraft; readonly missing: [] }
  | {
      readonly status: 'partial';
      readonly draft: RecipeImportDraft;
      readonly missing: readonly MissingField[];
    }
  | { readonly status: 'none'; readonly draft: null; readonly missing: [] };

/** Upload limits and accepted types of POST /import/image and /import/video. */
export const IMPORT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const IMPORT_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
export const MAX_IMPORT_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_VIDEO_BYTES = 25 * 1024 * 1024;

export const MAX_IMPORT_URL = 2000;

/** The trimmed post link, or null when it is empty, too long or not http(s). */
export function cleanPostUrl(value: string): string | null {
  const url = value.trim();
  if (url.length > MAX_IMPORT_URL) return null;
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}
