import { ChoiceChips, type ChipOption } from '@/components/recipes/choice-chips';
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

const TIME_OPTIONS: readonly ChipOption<TimeLimit>[] = TIME_LIMITS.map((minutes) => ({
  value: minutes,
  label: es.recipeFilters.upToMinutes(minutes),
}));

function choiceOptions(choices: readonly FilterChoice[]): readonly ChipOption<string>[] {
  return choices.map(({ key, label }) => ({ value: key, label }));
}

/** The Tipo de cocina, Tipo de platillo, Tiempo and Ingrediente filters of the Recetas list. */
export function RecipeFiltersPanel({
  filters,
  cuisines,
  courses,
  onChange,
  onClear,
}: RecipeFiltersPanelProps) {
  const strings = es.recipeFilters;
  return (
    <VStack space="md">
      {cuisines.length > 0 ? (
        <ChoiceChips
          label={strings.cuisine}
          options={choiceOptions(cuisines)}
          value={filters.cuisine}
          onChange={(cuisine) => onChange({ cuisine })}
        />
      ) : null}
      {courses.length > 0 ? (
        <ChoiceChips
          label={strings.course}
          options={choiceOptions(courses)}
          value={filters.course}
          onChange={(course) => onChange({ course })}
        />
      ) : null}
      <ChoiceChips
        label={strings.time}
        options={TIME_OPTIONS}
        value={filters.maxMinutes}
        onChange={(maxMinutes) => onChange({ maxMinutes })}
      />
      <VStack space="xs">
        <Text bold>{strings.ingredient}</Text>
        <Input>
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
      <Button variant="outline" className="min-h-11 self-end" onPress={onClear}>
        <ButtonText>{strings.clear}</ButtonText>
      </Button>
    </VStack>
  );
}
