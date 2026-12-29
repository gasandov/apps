import { normalizeForSearch } from '@/lib/recipe-search';
import type { AppStore } from '@/store/create-store';
import { type CloudPhotoOfRecipe, photoDateOf, photosToShow } from '@/store/recipe-photos';
import { MOCK_ID_PREFIX } from '@/store/synced-data';

import { type BackupData, type BackupRecipe, type BackupWeek, PHOTO_FOLDER } from './backup-json';

/** A photo to put in the ZIP. */
export type PhotoToPack = Readonly<{ path: string; photoUri: string; title: string }>;

/** Longest part of a title in the name of a photo. */
const MAX_NAME_LENGTH = 40;

/** A name that says which recipe it is, and works on any computer. The number makes it the only one. */
function photoPath(title: string, number: number): string {
  const name = normalizeForSearch(title)
    .replaceAll(/[^a-z\d]+/g, '-')
    .slice(0, MAX_NAME_LENGTH)
    .replaceAll(/^-+|-+$/g, '');
  return `${PHOTO_FOLDER}${[name, number].filter(Boolean).join('-')}.jpg`;
}

/** The rows of a table by one of their cells, each with its id. */
function rowsBy<Row extends object>(
  table: Readonly<Record<string, Row>>,
  keyOf: (row: Row) => string,
): (key: string) => (Row & { id: string })[] {
  const groups = new Map<string, (Row & { id: string })[]>();
  for (const [id, row] of Object.entries(table)) {
    const group = groups.get(keyOf(row)) ?? [];
    group.push({ ...row, id });
    groups.set(keyOf(row), group);
  }
  return (key) => groups.get(key) ?? [];
}

/**
 * All that a backup has of this device, as it is right now, and the photos that go
 * with it. Only what is listed here goes in: never chats, settings, the sync code
 * nor anything else that belongs to the device. `spaceId` is that of `SyncAccess`.
 */
export function collectBackup(
  store: AppStore,
  now: number,
  spaceId?: string,
): Readonly<{
  data: BackupData;
  photos: readonly PhotoToPack[];
  /** The titles of the recipes whose photo is another device's, and not on this one yet. */
  cloudOnly: readonly string[];
  /** The same, but of a space that this device left, so it can't get it. */
  leftBehind: readonly string[];
}> {
  const tables = store.getTables();
  const linesOf = rowsBy(store.getTable('recipeIngredients'), (line) => line.recipeId);
  const stepsOf = rowsBy(store.getTable('recipeSteps'), (step) => step.recipeId);
  const photos: PhotoToPack[] = [];

  // Those recently deleted too, so that they can still be recovered after a restore.
  const recipes = Object.entries(store.getTable('recipes'))
    .filter(([id]) => !id.startsWith(MOCK_ID_PREFIX))
    .map(([id, { photoUri, photoPickedAt: _pickedAt, deletedAt, ...recipe }]): BackupRecipe => {
      const favorite = tables.favorites?.[id];
      const isLink = /^https?:/i.test(photoUri);
      const photo =
        photoUri === '' || isLink ? undefined : photoPath(recipe.title, photos.length + 1);
      if (photo !== undefined) {
        photos.push({ path: photo, photoUri, title: recipe.title });
      }
      return {
        id,
        ...recipe,
        ...(photo !== undefined && { photo }),
        ...(isLink && { photoUrl: photoUri }),
        ...(photoUri !== '' && { photoPickedAt: photoDateOf(store, id) }),
        ...(favorite !== undefined && { favoriteAt: favorite.createdAt }),
        ...(deletedAt && { deletedAt }),
        ingredients: linesOf(id)
          .sort((a, b) => a.position - b.position)
          .map(({ recipeId: _recipeId, position: _position, ...line }) => line),
        steps: stepsOf(id)
          .sort((a, b) => a.position - b.position)
          .map((step) => ({ id: step.id, text: step.text })),
      };
    });

  // A week shows no dish of a deleted recipe, so neither does the file.
  const saved = new Set(recipes.filter((recipe) => !recipe.deletedAt).map(({ id }) => id));
  const dishes = Object.fromEntries(
    Object.entries(store.getTable('menuItems')).filter(([, dish]) => saved.has(dish.recipeId)),
  );
  const dishesOf = rowsBy(dishes, (dish) => dish.menuId);
  const mealsOutOf = rowsBy(store.getTable('mealsOut'), (mark) => mark.menuId);
  const itemsOf = rowsBy(store.getTable('groceryItems'), (item) => item.menuId);
  // By the id that rows point to. A list may have extras before its week has a menu.
  const weekStarts = new Set(
    [
      ...Object.values(dishes),
      ...Object.values(store.getTable('mealsOut')),
      ...Object.values(store.getTable('groceryItems')).filter((item) => item.extra),
    ].map(({ menuId }) => menuId),
  );
  const weeks = [...weekStarts].sort().map((menuId): BackupWeek => ({
    weekStart: menuId.replace(/^week-/, ''),
    dishes: dishesOf(menuId).map(({ menuId: _menuId, ...dish }) => dish),
    mealsOut: mealsOutOf(menuId).map(({ day, meal }) => ({ day, meal })),
    extras: itemsOf(menuId)
      .filter((item) => item.extra)
      .map((item) => ({
        id: item.id,
        name: item.ingredientName,
        quantity: item.totalQuantity,
        unit: item.unit,
        checked: item.checked,
        cleared: item.cleared,
      })),
  }));
  const shown = photosToShow(store, spaceId, now);
  const titlesOf = (isMissing: (photo: CloudPhotoOfRecipe) => boolean) =>
    recipes
      .filter(({ id }) => {
        const photo = shown.get(id);
        return photo !== undefined && isMissing(photo);
      })
      .map(({ title }) => title);
  return {
    data: { createdAt: now, recipes, weeks },
    photos,
    cloudOnly: titlesOf((photo) => photo.shown?.kind === 'remote'),
    leftBehind: titlesOf((photo) => photo.shown === undefined && photo.current.length > 0),
  };
}
