import { useState } from 'react';

import { AppDialog } from '@/components/app-dialog';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { FormField } from '@/components/recipes/form-field';
import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import type { SpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';

type JoinSpaceDialogProps = Readonly<{
  visible: boolean;
  request: SpaceRequest;
  onJoin: (typedCode: string) => void;
  onClose: () => void;
}>;

function errorOf(request: SpaceRequest): string | undefined {
  if (request.status === 'failed') {
    return es.sync.errors[request.error];
  }
  return request.status === 'done' && !request.isSaved ? es.sync.joinDialog.notSaved : undefined;
}

/** Asks for a code, after saying that the recipes of both devices will be combined. */
export function JoinSpaceDialog({ visible, request, onJoin, onClose }: JoinSpaceDialogProps) {
  const strings = es.sync;
  const texts = strings.joinDialog;
  const [typedCode, setTypedCode] = useState('');
  const isPending = request.status === 'pending';
  const join = () => {
    if (!isPending) onJoin(typedCode);
  };
  return (
    <AppDialog
      visible={visible}
      title={texts.title}
      closeLabel={strings.close}
      onRequestClose={onClose}
      overlay={<TurnstileHost topOnPhones />}
      footer={
        <Button className="min-h-12" isDisabled={isPending} onPress={join}>
          <ButtonText className="shrink text-center">
            {isPending ? texts.pending : texts.confirm}
          </ButtonText>
        </Button>
      }
    >
      <Text>{texts.combine}</Text>
      <Text>{texts.onlyYours}</Text>
      <FormField
        label={texts.field}
        accessibleLabel={strings.codeLabel}
        hint={texts.hint}
        error={errorOf(request)}
        value={typedCode}
        onChangeText={setTypedCode}
        onSubmitEditing={join}
        returnKeyType="go"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        spellCheck={false}
      />
    </AppDialog>
  );
}
