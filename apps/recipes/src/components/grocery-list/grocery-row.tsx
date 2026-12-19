import { View } from 'react-native';

import { ThemedIonicons } from '@/components/themed-icon';
import { Button } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { ingredientText } from '@/lib/ingredient-text';
import type { GroceryListItem } from '@/store/grocery';

type GroceryRowProps = Readonly<{
  item: GroceryListItem;
  onToggle: (item: GroceryListItem) => void;
  /** Only for items added by hand: removes them from the list. */
  onRemove?: (item: GroceryListItem) => void;
}>;

/** One item of the list: a checkbox row with its amount, and a remove button for extras. */
export function GroceryRow({ item, onToggle, onRemove }: GroceryRowProps) {
  const text = ingredientText({
    quantity: item.quantity,
    unit: item.unit,
    ingredientName: item.name,
    note: '',
    scalable: true,
  });
  return (
    <HStack className="items-center">
      <Pressable
        role="checkbox"
        aria-checked={item.checked}
        aria-label={text}
        onPress={() => onToggle(item)}
        className="min-h-12 flex-1 flex-row items-center gap-3 rounded-lg px-1 active:bg-muted/50 web:hover:bg-muted/50 web:focus-visible:ring-2 web:focus-visible:ring-primary"
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
        >
          <ThemedIonicons
            name={item.checked ? 'checkbox' : 'square-outline'}
            size={24}
            colorClassName={item.checked ? 'accent-highlight' : 'accent-muted-foreground'}
          />
        </View>
        <Text
          className={`flex-1 ${item.checked ? 'text-muted-foreground line-through' : 'text-foreground'}`}
        >
          {text}
        </Text>
      </Pressable>
      {onRemove === undefined ? null : (
        <Button
          variant="ghost"
          className="min-h-11 min-w-11 px-0"
          accessibilityLabel={es.groceryList.removeExtra(item.name)}
          onPress={() => onRemove(item)}
        >
          <ThemedIonicons name="close" size={20} colorClassName="accent-muted-foreground" />
        </Button>
      )}
    </HStack>
  );
}
