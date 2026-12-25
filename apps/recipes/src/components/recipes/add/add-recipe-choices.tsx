import { View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';

type Choice = keyof typeof es.addRecipe.choices;

const CHOICES: readonly Readonly<{ choice: Choice; icon: IconName }>[] = [
  { choice: 'import', icon: 'file-import' },
  { choice: 'dictate', icon: 'microphone' },
  { choice: 'write', icon: 'pen-to-square' },
];

type AddRecipeChoicesProps = Readonly<{ onChoose: (choice: Choice) => void }>;

/** The ways to add a recipe, each a button with its name and what it needs. */
export function AddRecipeChoices({ onChoose }: AddRecipeChoicesProps) {
  return (
    <VStack className="gap-3">
      {CHOICES.map(({ choice, icon }) => {
        const { title, description } = es.addRecipe.choices[choice];
        return (
          <Button
            key={choice}
            variant="outline"
            className="min-h-16 justify-start gap-3 p-3"
            aria-label={es.addRecipe.choiceLabel(title, description)}
            onPress={() => onChoose(choice)}
          >
            {/* The icons differ in width; the texts must line up. */}
            <View className="w-[28px] items-center">
              <Icon name={icon} size={22} colorClassName="accent-primary" />
            </View>
            <VStack className="min-w-0 flex-1">
              <Text className="font-semibold">{title}</Text>
              <Text className="text-sm text-muted-foreground">{description}</Text>
            </VStack>
            <Icon name="chevron-right" size={14} colorClassName="accent-muted-foreground" />
          </Button>
        );
      })}
    </VStack>
  );
}
