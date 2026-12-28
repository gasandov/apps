import { useState } from 'react';
import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { FormField } from '@/components/recipes/form-field';
import { DialogButton } from '@/components/sync/dialog-button';
import { Text } from '@/components/ui/text';
import type { SpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';
import { textOfSyncError } from '@/lib/sync/sync-view';

type JoinSpaceDialogProps = Readonly<{
  visible: boolean;
  request: SpaceRequest;
  onJoin: (typedCode: string) => void;
  /** Also cancels what is being asked. */
  onClose: () => void;
  onClosed: () => void;
}>;

function errorOf(request: SpaceRequest): string | undefined {
  if (request.status === 'failed') {
    return textOfSyncError(request.error, Platform.OS === 'web');
  }
  return request.status === 'done' && !request.isSaved ? es.sync.joinDialog.notSaved : undefined;
}

/** Asks for a code, after saying that the recipes of both devices will be combined. */
export function JoinSpaceDialog({
  visible,
  request,
  onJoin,
  onClose,
  onClosed,
}: JoinSpaceDialogProps) {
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
      onClosed={onClosed}
      overlay={<TurnstileHost topOnPhones />}
      footer={
        <DialogButton
          label={texts.confirm}
          busyLabel={isPending ? texts.pending : undefined}
          onPress={join}
        />
      }
    >
      <Text>{texts.combine}</Text>
      <Text>{texts.deletedBefore}</Text>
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
