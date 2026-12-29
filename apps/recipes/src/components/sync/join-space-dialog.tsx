import { useState } from 'react';
import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { FormField } from '@/components/recipes/form-field';
import { DialogButton } from '@/components/sync/dialog-button';
import { Text } from '@/components/ui/text';
import { useSpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';
import { appMembership } from '@/lib/sync/app-membership';
import type { SpaceRequest } from '@/lib/sync/space-request';
import { textOfSyncError } from '@/lib/sync/sync-view';

type JoinSpaceDialogProps = Readonly<{
  visible: boolean;
  /** The code that a link brought, to fill it in at first. */
  linkedCode?: string;
  /** The person closed it, which cancels what is being asked, or this device joined. */
  onClose: () => void;
  onClosed: () => void;
}>;

function errorOf(request: SpaceRequest): string | undefined {
  if (request.status === 'failed') {
    return textOfSyncError(request.error, Platform.OS === 'web');
  }
  return request.status === 'done' && !request.isSaved ? es.sync.joinDialog.notSaved : undefined;
}

/**
 * Asks for a code, after saying that the recipes of both devices will be combined, and joins with
 * it. Give it another `key` each time it opens, to start with nothing typed or asked.
 */
export function JoinSpaceDialog({ visible, linkedCode, onClose, onClosed }: JoinSpaceDialogProps) {
  const strings = es.sync;
  const texts = strings.joinDialog;
  const [typedCode, setTypedCode] = useState(linkedCode ?? '');
  const isFromLink = linkedCode !== undefined;
  const { request, start, cancel } = useSpaceRequest();
  const isPending = request.status === 'pending';
  function join() {
    if (!isPending) {
      void start(
        (signal) => appMembership.joinSpace(typedCode, signal),
        (isSaved) => {
          if (isSaved) onClose();
        },
      );
    }
  }
  return (
    <AppDialog
      visible={visible}
      title={isFromLink ? texts.fromLink.title : texts.title}
      closeLabel={strings.close}
      onRequestClose={() => {
        cancel();
        onClose();
      }}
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
      {/* First, so that it is in view next to the button on any screen. */}
      {isFromLink ? <Text bold>{texts.fromLink.onlyYours}</Text> : null}
      <Text>{texts.combine}</Text>
      <Text>{texts.deletedBefore}</Text>
      {isFromLink ? null : <Text>{texts.onlyYours}</Text>}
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
