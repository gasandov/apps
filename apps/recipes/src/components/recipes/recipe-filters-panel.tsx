import { View } from 'react-native';

import { SelectField, type SelectOption } from '@/components/select-field';
import { Button, ButtonText } from '@/components/ui/button';
import { Input, InputField } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import {
  type FilterChoice,
  type RecipeFilters,
  TIME_LIMITS,
  type TimeLimit,
} from '@/lib/recipe-filters';

type RecipeFiltersPanelProps = Readonly<{
  filters: RecipeFilters;
  /** Cuisines and courses found in the saved recipes. */
  cuisines: readonly FilterChoice[];
  courses: readonly FilterChoice[];
  onChange: (changes: Partial<RecipeFilters>) => void;
  onClear: () => void;
}>;

/** Fields share the row evenly and wrap when they would get too narrow to read. */
const FIELD_CLASS = 'min-w-32 flex-1 basis-32';

const ANY = { value: null, label: es.recipeFilters.any } as const;

const TIME_OPTIONS: readonly SelectOption<TimeLimit | null>[] = [
  ANY,
  ...TIME_LIMITS.map((minutes) => ({
    value: minutes,
    label: es.recipeFilters.upToMinutes(minutes),
  })),
];

function choiceOptions(choices: readonly FilterChoice[]): readonly SelectOption<string | null>[] {
  return [ANY, ...choices.map(({ key, label }) => ({ value: key, label }))];
}

/**
 * The Tipo de platillo, Tipo de cocina, Tiempo, Ingrediente and Favoritas filters
 * of the Recetas list: one row on wide windows; on phones they wrap.
 */
export function RecipeFiltersPanel({
  filters,
  cuisines,
  courses,
  onChange,
  onClear,
}: RecipeFiltersPanelProps) {
  const strings = es.recipeFilters;
  return (
    <View className="flex-row flex-wrap items-end gap-3">
      {courses.length > 0 ? (
        <SelectField
          className={FIELD_CLASS}
          label={strings.course}
          options={choiceOptions(courses)}
          value={filters.course}
          onChange={(course) => onChange({ course })}
        />
      ) : null}
      {cuisines.length > 0 ? (
        <SelectField
          className={FIELD_CLASS}
          label={strings.cuisine}
          options={choiceOptions(cuisines)}
          value={filters.cuisine}
          onChange={(cuisine) => onChange({ cuisine })}
        />
      ) : null}
      <SelectField
        className={FIELD_CLASS}
        label={strings.time}
        options={TIME_OPTIONS}
        value={filters.maxMinutes}
        onChange={(maxMinutes) => onChange({ maxMinutes })}
      />
      <VStack space="xs" className={FIELD_CLASS}>
        <Text size="sm" bold>
          {strings.ingredient}
        </Text>
        <Input className="min-h-11">
          <InputField
            value={filters.ingredient}
            onChangeText={(ingredient) => onChange({ ingredient })}
            placeholder={strings.ingredientPlaceholder}
            aria-label={strings.ingredientLabel}
            autoCorrect={false}
            returnKeyType="search"
          />
        </Input>
      </VStack>
      <Button
        variant={filters.favoritesOnly ? 'default' : 'outline'}
        className="min-h-11"
        // gluestack's Button reads `role`; it ignores accessibilityRole and forces "button".
        role="checkbox"
        aria-checked={filters.favoritesOnly}
        onPress={() => onChange({ favoritesOnly: !filters.favoritesOnly })}
      >
        <ButtonText>{strings.favorites}</ButtonText>
      </Button>
      <Button variant="outline" className="ml-auto min-h-11" onPress={onClear}>
        <ButtonText>{strings.clear}</ButtonText>
      </Button>
    </View>
  );
}
