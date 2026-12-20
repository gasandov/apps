import { Button, ButtonText } from '@/components/ui/button';
import { ChoiceChips, type ChipOption } from '@/components/recipes/choice-chips';
import { ServingsStepper } from '@/components/recipes/servings-stepper';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { COURSES, courseLabel, isCourse, toggleDishDay, type Meal } from '@/lib/menu';
import { DAYS_IN_WEEK, dateOfDay, dayLabel } from '@/lib/week';
import type { DishPlacement } from '@/store/menus';

type DishFormProps = Readonly<{
  weekStart: string;
  value: DishPlacement;
  /** The meals that can be chosen, in order. */
  meals: readonly Meal[];
  /** Hides the course chips when the recipe already says its course. */
  hideCourse?: boolean;
  onChange: (value: DishPlacement) => void;
}>;

function courseOptions(current: string): readonly ChipOption<string>[] {
  const options = COURSES.map((course) => ({ value: course, label: courseLabel(course) }));
  // A course written another way (e.g. by CHEF later) stays choosable.
  return isCourse(current) ? options : [...options, { value: current, label: current }];
}

/** The day, meal, course and servings of a dish on the menu. */
export function DishForm({ weekStart, value, meals, hideCourse = false, onChange }: DishFormProps) {
  const mealOptions: readonly ChipOption<Meal>[] = meals.map((meal) => ({
    value: meal,
    label: es.menu.meals[meal],
  }));

  return (
    <VStack space="lg">
      <ServingsStepper
        servings={value.servings}
        onChange={(servings) => onChange({ ...value, servings })}
      />
      {hideCourse ? null : (
        <ChoiceChips
          label={es.dishForm.course}
          options={courseOptions(value.course)}
          value={value.course}
          allowAny={false}
          wrap
          onChange={(course) => onChange({ ...value, course: course ?? value.course })}
        />
      )}
      <VStack space="xs">
        <Text bold>{es.dishForm.day}</Text>
        <HStack space="sm" className="flex-wrap">
          {Array.from({ length: DAYS_IN_WEEK }, (_, day) => {
            const checked = day >= value.day && day < value.day + value.days;
            return (
              <Button
                key={day}
                size="sm"
                variant={checked ? 'default' : 'outline'}
                className="min-h-11 min-w-11"
                role="checkbox"
                aria-checked={checked}
                aria-label={dayLabel(weekStart, day)}
                onPress={() => onChange({ ...value, ...toggleDishDay(value, day) })}
              >
                <ButtonText>
                  {es.week.shortDayDate(
                    es.week.shortDays[day] ?? '',
                    dateOfDay(weekStart, day).getDate(),
                  )}
                </ButtonText>
              </Button>
            );
          })}
        </HStack>
        <Text size="sm" className="text-muted-foreground">
          {es.dishForm.daysHint}
        </Text>
      </VStack>
      {mealOptions.length > 1 ? (
        <ChoiceChips
          label={es.dishForm.meal}
          options={mealOptions}
          value={value.meal}
          allowAny={false}
          wrap
          onChange={(meal) => onChange({ ...value, meal: meal ?? value.meal })}
        />
      ) : null}
    </VStack>
  );
}
