import { useState } from 'react';

import { FieldButton } from '@/components/fields/field-button';
import { TextField } from '@/components/fields/text-field';
import { ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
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
      <TextField
        className="flex-1"
        value={name}
        onChangeText={setName}
        placeholder={es.groceryList.addPlaceholder}
        aria-label={es.groceryList.addLabel}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={submit}
      />
      <FieldButton isDisabled={!canAdd} onPress={submit}>
        <ButtonText>{es.groceryList.add}</ButtonText>
      </FieldButton>
    </HStack>
  );
}
