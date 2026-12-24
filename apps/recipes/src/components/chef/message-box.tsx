import { useState } from 'react';

import { Icon } from '@/components/icon';
import { Button } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Input, InputField } from '@/components/ui/input';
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
      <Input className="min-h-11 flex-1">
        <InputField
          value={text}
          onChangeText={setText}
          placeholder={es.chef.chat.inputPlaceholder}
          // gluestack reads `aria-label` (it defaults to "Input Field"), not accessibilityLabel.
          aria-label={es.chef.chat.inputLabel}
          maxLength={MAX_MESSAGE_LENGTH}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={submit}
        />
      </Input>
      <Button
        className="min-h-11 min-w-11"
        isDisabled={!canSend}
        aria-label={es.chef.chat.send}
        onPress={submit}
      >
        <Icon name="paper-plane" size={16} colorClassName="accent-primary-foreground" />
      </Button>
    </HStack>
  );
}
