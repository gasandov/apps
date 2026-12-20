import type { ImportReply } from '@apps/shared';

/** The import reply, from @apps/shared; "none" means no recipe was found. */
export type ImportResult = ImportReply;

/** Shapes of the CHEF API (apps/recipes-api/src/chef). Kept in step by hand: the two packages share no code. */

export type ChefMessage = Readonly<{ role: 'user' | 'assistant'; content: string }>;

export const MEALS = ['breakfast', 'lunch', 'dinner'] as const;
export type Meal = (typeof MEALS)[number];

export type MenuRecipe = Readonly<{
  id: string;
  title: string;
  cuisine: string;
  course: string;
  servings: number;
  ingredients: readonly string[];
}>;

export type MenuPreferences = Readonly<{
  /** 0 (Monday) to 6 (Sunday). */
  days: readonly number[];
  meals: readonly Meal[];
  servings: number;
  cuisines: readonly string[];
  restrictions: readonly string[];
  note: string;
}>;

export type MenuRequest = Readonly<{
  recipes: readonly MenuRecipe[];
  preferences: MenuPreferences;
}>;

export type MenuItem = Readonly<{ day: number; meal: Meal; recipeId: string; servings: number }>;

export type MenuReply = Readonly<{
  items: readonly MenuItem[];
  note: string;
  /** Recipe IDs CHEF used more than once. */
  repeated: readonly string[];
}>;

export type CookRecipe = Readonly<{ id: string; title: string; ingredients: readonly string[] }>;

export type CookRequest = Readonly<{ have: readonly string[]; recipes: readonly CookRecipe[] }>;

export type CookPick = Readonly<{ recipeId: string; tip: string }>;

export type CookReply = Readonly<{ picks: readonly CookPick[] }>;

/** The one saved recipe a question is about (apps/recipes-api/src/chef/recipe-chat.ts). */
export type ChatRecipe = Readonly<{
  title: string;
  servings: number;
  ingredients: readonly string[];
  steps: readonly string[];
}>;

export type ChatReply = Readonly<{ reply: string; remaining: number | undefined }>;

export type Usage = Readonly<{ remaining: number; limit: number }>;

/** What went wrong, in the terms the screens show (each has a Spanish message in `es.chef.errors`). */
export type ChefErrorKind =
  'offline' | 'daily_limit' | 'bot_check' | 'no_match' | 'unavailable' | 'invalid';
