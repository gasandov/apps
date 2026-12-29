import { createMergeableStore, type MergeableStore } from 'tinybase/with-schemas';

import { MEALS } from '@/lib/menu';
import { SOURCE_TYPES, UNIT_CODES } from '@apps/shared';

import { acceptFutureEdits, createStoreClock } from './future-edits';

/**
 * Creates the app's on-device store with its schema.
 *
 * A MergeableStore, as sync through Cloudflare Durable Objects (decision 0009)
 * needs the time of every change. It never connects to the server itself: each
 * table, value and recipe cell here is listed in `synced-data.ts`, which says
 * whether it syncs.
 *
 * Every row id is a client-generated UUID, except `favorites`, whose row id
 * is the recipe id so a recipe can only be a favorite once, `menus`, whose
 * row id is made from its week (see `menuIdForWeek` and decision 0015), and the
 * sample recipes, whose ids are the same on every device (`sample-recipes.ts`).
 *
 * The app itself passes nothing: a random `uniqueId` and the real time are what
 * its changes must be stamped with. What was saved while the clock was ahead can
 * still be edited (see `future-edits.ts`).
 */
export function createAppStore(uniqueId?: string, getNow?: () => number) {
  const clock = createStoreClock(getNow);
  const store = createMergeableStore(uniqueId, clock.getNow).setSchema(
    {
      recipes: {
        title: { type: 'string', default: '' },
        description: { type: 'string', default: '' },
        notes: { type: 'string', default: '' },
        cuisine: { type: 'string', default: '' },
        course: { type: 'string', default: '' },
        baseServings: { type: 'number', default: 4 },
        prepMinutes: { type: 'number', allowNull: true, default: null },
        cookMinutes: { type: 'number', allowNull: true, default: null },
        photoUri: { type: 'string', default: '' },
        // When the person picked `photoUri` (`dateOfPick`); 0 if there is none, or it is from before this.
        photoPickedAt: { type: 'number', default: 0 },
        sourceUrl: { type: 'string', default: '' },
        sourceType: { enum: [...SOURCE_TYPES], default: 'manual' },
        createdAt: { type: 'number', default: 0 },
        updatedAt: { type: 'number', default: 0 },
        // When it was moved to «Eliminadas recientemente»; null if it isn't there (`recently-deleted.ts`).
        deletedAt: { type: 'number', allowNull: true, default: null },
      },
      recipeIngredients: {
        recipeId: { type: 'string', default: '' },
        position: { type: 'number', default: 0 },
        quantity: { type: 'number', allowNull: true, default: null },
        unit: { enum: UNIT_CODES, allowNull: true, default: null },
        ingredientName: { type: 'string', default: '' },
        note: { type: 'string', default: '' },
        scalable: { type: 'boolean', default: true },
      },
      recipeSteps: {
        recipeId: { type: 'string', default: '' },
        position: { type: 'number', default: 0 },
        text: { type: 'string', default: '' },
      },
      // The photos of recipes in the cloud, by their id (`recipe-photos.ts`).
      recipePhotos: {
        recipeId: { type: 'string', default: '' },
        pickedAt: { type: 'number', default: 0 },
        // Since when it isn't the recipe's photo any more; null if it is.
        replacedAt: { type: 'number', allowNull: true, default: null },
      },
      // The space that has each of those photos, as far as this device knows. It never syncs.
      photoPlaces: {
        space: { type: 'string', default: '' },
      },
      // Photos of this device that were replaced before they went up, by their id. It never syncs.
      photosWaiting: {
        recipeId: { type: 'string', default: '' },
        photoUri: { type: 'string', default: '' },
        pickedAt: { type: 'number', default: 0 },
      },
      ingredients: {
        name: { type: 'string', default: '' },
        storeSection: { type: 'string', default: '' },
      },
      favorites: {
        createdAt: { type: 'number', default: 0 },
      },
      menus: {
        weekStart: { type: 'string', default: '' },
        generatedBy: { enum: ['user', 'chef', 'random'], default: 'user' },
      },
      menuItems: {
        menuId: { type: 'string', default: '' },
        day: { type: 'number', default: 0 },
        // Shown as desayuno, comida and cena; comida is the default meal.
        meal: { enum: MEALS, default: 'lunch' },
        course: { type: 'string', default: '' },
        recipeId: { type: 'string', default: '' },
        // Servings for each day; the dish is cooked once and eaten `days` days in a row.
        servings: { type: 'number', default: 4 },
        days: { type: 'number', default: 1 },
      },
      // «Comemos fuera» marks: a meal of a day with no cooking. Row id from
      // `mealOutRowId`, so a meal can only be marked once.
      mealsOut: {
        menuId: { type: 'string', default: '' },
        day: { type: 'number', default: 0 },
        meal: { enum: MEALS, default: 'lunch' },
      },
      // The one CHEF conversation, kept on the device (decision 0033).
      chefMessages: {
        role: { enum: ['user', 'assistant'], default: 'user' },
        content: { type: 'string', default: '' },
        createdAt: { type: 'number', default: 0 },
      },
      // Questions to CHEF about one saved recipe; deleted with the recipe.
      recipeMessages: {
        recipeId: { type: 'string', default: '' },
        role: { enum: ['user', 'assistant'], default: 'user' },
        content: { type: 'string', default: '' },
        createdAt: { type: 'number', default: 0 },
      },
      groceryItems: {
        menuId: { type: 'string', default: '' },
        ingredientName: { type: 'string', default: '' },
        totalQuantity: { type: 'number', allowNull: true, default: null },
        unit: { enum: UNIT_CODES, allowNull: true, default: null },
        checked: { type: 'boolean', default: false },
        extra: { type: 'boolean', default: false },
        // A ticked item put away with "Limpiar marcados". It only counts while the item is ticked.
        cleared: { type: 'boolean', default: false },
      },
    },
    {
      sampleRecipesAdded: { type: 'boolean', default: false },
      // The notice about where recipes are stored was read on this device; it never shows again.
      storageNoticeDismissed: { type: 'boolean', default: false },
      // The space of which this device has read that no more photos fit; '' if of none.
      photosFullDismissed: { type: 'string', default: '' },
      // Optional meals of the weekly menu, turned on in Ajustes; comida is always on.
      showBreakfast: { type: 'boolean', default: false },
      showDinner: { type: 'boolean', default: false },
      // 'system' | 'light' | 'dark', chosen in Ajustes (ADR 0019); read with parseColorScheme.
      colorScheme: { type: 'string', default: 'system' },
      // «Siempre tengo» in «Cocinar con lo que tengo»: pantry staples ignored when matching, one per line.
      pantryStaples: { type: 'string', default: 'sal\npimienta\nagua' },
    },
  );
  return acceptFutureEdits(store, clock);
}

export type AppStore = ReturnType<typeof createAppStore>;

/** The store's tables and values schemas, for typing TinyBase's React hooks. */
export type AppSchemas = AppStore extends MergeableStore<infer Schemas> ? Schemas : never;
