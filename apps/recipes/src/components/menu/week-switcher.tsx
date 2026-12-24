import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { Icon } from '@/components/icon';
import { es } from '@/i18n/es';
import { addWeeks, weekRangeLabel, weekStartOf } from '@/lib/week';

type WeekSwitcherProps = Readonly<{
  weekStart: string;
  today: Date;
  /** The earliest week that can be shown; any week when left out. */
  minWeek?: string;
  onChange: (weekStart: string) => void;
}>;

/** The week's dates between "previous" and "next" buttons, and a way back to this week. */
export function WeekSwitcher({ weekStart, today, minWeek, onChange }: WeekSwitcherProps) {
  const thisWeek = weekStartOf(today);
  return (
    <VStack space="xs">
      <HStack space="sm" className="items-center">
        <Button
          variant="outline"
          className="min-h-11 min-w-11 px-0"
          accessibilityLabel={es.menu.previousWeek}
          isDisabled={minWeek !== undefined && weekStart <= minWeek}
          onPress={() => onChange(addWeeks(weekStart, -1))}
        >
          <Icon name="chevron-left" size={20} colorClassName="accent-foreground" />
        </Button>
        <Text bold size="lg" className="flex-1 text-center" aria-live="polite">
          {weekRangeLabel(weekStart, today)}
        </Text>
        <Button
          variant="outline"
          className="min-h-11 min-w-11 px-0"
          accessibilityLabel={es.menu.nextWeek}
          onPress={() => onChange(addWeeks(weekStart, 1))}
        >
          <Icon name="chevron-right" size={20} colorClassName="accent-foreground" />
        </Button>
      </HStack>
      {weekStart === thisWeek ? null : (
        <Button variant="link" className="min-h-11 self-center" onPress={() => onChange(thisWeek)}>
          <ButtonText>{es.menu.thisWeek}</ButtonText>
        </Button>
      )}
    </VStack>
  );
}
