import { Link } from 'expo-router';

import { RecipeRow } from '@/components/menu/recipe-row';
import { Icon } from '@/components/icon';
import { es } from '@/i18n/es';
import { courseLabel, type PlannedDish } from '@/lib/menu';
import { batchServings } from '@/lib/servings';

type DishRowProps = Readonly<{
  dish: PlannedDish;
  /** On a past week: opens the recipe instead of the dish's editor. */
  readOnly?: boolean;
}>;

/** One planned dish: photo, name, course and servings; opens the dish to change or remove it. */
export function DishRow({ dish, readOnly = false }: DishRowProps) {
  const basics = es.menu.dishDetails(
    courseLabel(dish.course),
    es.recipeDetail.servingsValue(dish.servings),
  );
  // A dish eaten over several days says how long it lasts on the day it is cooked,
  // and its later days say "Sobras".
  const details = dish.leftover
    ? es.menu.leftoverDetails(basics)
    : dish.days > 1
      ? es.menu.dishSpan(basics, es.menu.daysValue(dish.days))
      : basics;
  return (
    <Link
      href={
        readOnly
          ? {
              pathname: '/recipes/[id]',
              params: { id: dish.recipeId, servings: String(batchServings(dish)) },
            }
          : { pathname: '/menu/dish/[id]', params: { id: dish.id } }
      }
      asChild
    >
      <RecipeRow
        recipeId={dish.recipeId}
        photoUri={dish.photoUri}
        title={dish.title}
        details={details}
        accessibilityRole="link"
        accessibilityLabel={
          readOnly
            ? es.menu.viewDishLabel(dish.title, details)
            : es.menu.editDishLabel(dish.title, details)
        }
        trailing={<Icon name="chevron-right" size={18} colorClassName="accent-muted-foreground" />}
      />
    </Link>
  );
}
