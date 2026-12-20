import { AccessibilityInfo } from 'react-native';

import { Icon } from '@/components/icon';
import { Button } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { MAX_SERVINGS, MIN_SERVINGS, stepServings } from '@/lib/servings';

type ServingsStepperProps = Readonly<{
  servings: number;
  /** Defaults to "Porciones"; the recipe form says what the number stands for. */
  label?: string;
  onChange: (servings: number) => void;
}>;

/** "Porciones" selector: − and + buttons around the current number of servings. */
export function ServingsStepper({
  servings,
  label = es.recipeDetail.servings,
  onChange,
}: ServingsStepperProps) {
  function change(step: number) {
    const next = stepServings(servings, step);
    onChange(next);
    // Android reads the live region; iOS needs an explicit announcement.
    AccessibilityInfo.announceForAccessibility(es.recipeDetail.servingsValue(next));
  }

  return (
    <HStack className="items-center justify-between rounded-xl border border-border bg-card py-3 pl-4 pr-3">
      <HStack space="sm" className="items-center">
        <Icon
          name="user-group"
          size={20}
          colorClassName="accent-foreground"
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
        <Text bold>{label}</Text>
      </HStack>
      <HStack space="xs" className="items-center">
        <Button
          variant="secondary"
          className="h-11 w-11 rounded-full p-0"
          accessibilityLabel={es.recipeDetail.fewerServings}
          isDisabled={servings <= MIN_SERVINGS}
          onPress={() => change(-1)}
        >
          <Icon name="minus" size={20} colorClassName="accent-secondary-foreground" />
        </Button>
        <Text
          size="xl"
          bold
          className="min-w-11 text-center"
          aria-label={es.recipeDetail.servingsValue(servings)}
          aria-live="polite"
        >
          {servings}
        </Text>
        <Button
          className="h-11 w-11 rounded-full p-0"
          accessibilityLabel={es.recipeDetail.moreServings}
          isDisabled={servings >= MAX_SERVINGS}
          onPress={() => change(1)}
        >
          <Icon name="plus" size={20} colorClassName="accent-primary-foreground" />
        </Button>
      </HStack>
    </HStack>
  );
}
