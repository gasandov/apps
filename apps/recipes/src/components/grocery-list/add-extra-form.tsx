import { useState } from 'react';

import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Input, InputField } from '@/components/ui/input';
import { es } from '@/i18n/es';

type AddExtraFormProps = Readonly<{
  onAdd: (name: string) => void;
}>;

/** A text field and "Agregar" button to put something on the list by hand ("servilletas"). */
export function AddExtraForm({ onAdd }: AddExtraFormProps) {
  const [name, setName] = useState('');
  const canAdd = name.trim() !== '';

  function submit() {
    if (!canAdd) {
      return;
    }
    onAdd(name);
    setName('');
  }

  return (
    <HStack space="sm" className="items-center">
      <Input className="min-h-11 flex-1">
        <InputField
          value={name}
          onChangeText={setName}
          placeholder={es.groceryList.addPlaceholder}
          // gluestack reads `aria-label` (it defaults to "Input Field"), not accessibilityLabel.
          aria-label={es.groceryList.addLabel}
          returnKeyType="done"
          submitBehavior="submit"
          onSubmitEditing={submit}
        />
      </Input>
      <Button className="min-h-11" isDisabled={!canAdd} onPress={submit}>
        <ButtonText>{es.groceryList.add}</ButtonText>
      </Button>
    </HStack>
  );
}
