import type { AppSchemas } from './create-store';

/**
 * What syncs between devices (decision 0028). `relay-copy.ts` copies it, and
 * keeps everything else at home.
 */

type Tables = AppSchemas[0];

/** Recipes choose cell by cell, as one of theirs stays on the device. Other tables choose whole. */
type TableChoices = {
  [TableId in keyof Tables]: TableId extends 'recipes'
    ? Record<keyof Tables[TableId], boolean>
    : boolean;
};

/** True for what syncs. A new table, recipe cell or value doesn't compile until it is listed. */
const SYNCED_TABLES = {
  recipes: {
    title: true,
    description: true,
    notes: true,
    cuisine: true,
    course: true,
    baseServings: true,
    prepMinutes: true,
    cookMinutes: true,
    // Points to a file that only this device has, so it never syncs (decision 0013). What syncs is `recipePhotos`.
    photoUri: false,
    photoPickedAt: false,
    sourceUrl: true,
    sourceType: true,
    createdAt: true,
    updatedAt: true,
    deletedAt: true,
  },
  recipeIngredients: true,
  recipeSteps: true,
  recipePhotos: true,
  // What this device knows. In another space it isn't true.
  photoPlaces: false,
  photosWaiting: false,
  ingredients: true,
  favorites: true,
  menus: true,
  menuItems: true,
  mealsOut: true,
  groceryItems: true,
  // The chats stay on the device (decision 0033).
  chefMessages: false,
  recipeMessages: false,
} satisfies TableChoices;

const SYNCED_VALUES = {
  showBreakfast: true,
  showDinner: true,
  pantryStaples: true,
  colorScheme: false,
  // Says what this device did, not what the household has.
  sampleRecipesAdded: false,
  // The notice is about this device, so each one shows its own.
  storageNoticeDismissed: false,
  photosFullDismissed: false,
} satisfies Record<keyof AppSchemas[1], boolean>;

/** Development mock recipes and their rows have ids that start with this, and never sync. */
export const MOCK_ID_PREFIX = 'mock-';

// A Map and Sets, as ids from the server may be anything, even the name of an object's own method.
const tableChoices = new Map<string, boolean | ReadonlySet<string>>(
  Object.entries(SYNCED_TABLES).map(([tableId, choice]) => [
    tableId,
    typeof choice === 'boolean' ? choice : idsThatSync(choice),
  ]),
);
const syncedValueIds = idsThatSync(SYNCED_VALUES);

function idsThatSync(choices: Readonly<Record<string, boolean>>): ReadonlySet<string> {
  return new Set(Object.keys(choices).filter((id) => choices[id]));
}

/** Ids that aren't in the lists, such as those of a newer app version, don't sync. */
export function cellSyncs(tableId: string, cellId: string): boolean {
  const choice = tableChoices.get(tableId) ?? false;
  return typeof choice === 'boolean' ? choice : choice.has(cellId);
}

/** Whether any of the table syncs. */
export function tableSyncs(tableId: string): boolean {
  return Boolean(tableChoices.get(tableId));
}

export function valueSyncs(valueId: string): boolean {
  return syncedValueIds.has(valueId);
}
