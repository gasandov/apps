import { useState } from 'react';

import { FieldButton } from '@/components/fields/field-button';
import { TextField } from '@/components/fields/text-field';
import { Icon } from '@/components/icon';
import { HStack } from '@/components/ui/hstack';
import { es } from '@/i18n/es';
import { MAX_MESSAGE_LENGTH } from '@/lib/chef/chat-history';

type MessageBoxProps = Readonly<{
  disabled: boolean;
  onSend: (text: string) => void;
  /** Side padding, to line up with the page or sheet around it. */
  className: string;
}>;

/** The text field and send button at the bottom of the chat. */
export function MessageBox({ disabled, onSend, className }: MessageBoxProps) {
  const [text, setText] = useState('');
  const canSend = !disabled && text.trim() !== '';

  function submit() {
    if (!canSend) return;
    onSend(text);
    setText('');
  }

  return (
    <HStack
      space="sm"
      className={`items-center border-t border-border bg-background py-3 ${className}`}
    >
      <TextField
        className="flex-1"
        value={text}
        onChangeText={setText}
        placeholder={es.chef.chat.inputPlaceholder}
        aria-label={es.chef.chat.inputLabel}
        maxLength={MAX_MESSAGE_LENGTH}
        returnKeyType="send"
        submitBehavior="submit"
        onSubmitEditing={submit}
      />
      <FieldButton isDisabled={!canSend} aria-label={es.chef.chat.send} onPress={submit}>
        <Icon name="paper-plane" size={16} colorClassName="accent-primary-foreground" />
      </FieldButton>
    </HStack>
  );
}
