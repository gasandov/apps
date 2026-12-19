import { Link } from 'expo-router';

import { RecipeRow } from '@/components/menu/recipe-row';
import { ThemedIonicons } from '@/components/themed-icon';
import { es } from '@/i18n/es';
import { courseLabel, type PlannedDish } from '@/lib/menu';

/** One planned dish: photo, name, course and servings; opens the dish to change or remove it. */
export function DishRow({ dish }: Readonly<{ dish: PlannedDish }>) {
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
    <Link href={{ pathname: '/menu/dish/[id]', params: { id: dish.id } }} asChild>
      <RecipeRow
        recipeId={dish.recipeId}
        photoUri={dish.photoUri}
        title={dish.title}
        details={details}
        accessibilityRole="link"
        accessibilityLabel={es.menu.editDishLabel(dish.title, details)}
        trailing={
          <ThemedIonicons
            name="chevron-forward"
            size={18}
            colorClassName="accent-muted-foreground"
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        }
      />
    </Link>
  );
}
