import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { FieldError } from '@/components/recipes/form-field';
import { DialogButton } from '@/components/sync/dialog-button';
import { SyncCode } from '@/components/sync/sync-code';
import { SyncQr } from '@/components/sync/sync-qr';
import { Text } from '@/components/ui/text';
import type { SpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';
import { textOfSyncError } from '@/lib/sync/sync-view';

type CreateSpaceDialogProps = Readonly<{
  visible: boolean;
  request: SpaceRequest;
  onCreate: () => void;
  onClose: () => void;
  onClosed: () => void;
}>;

/** Says what a code is, asks for one, and then shows it: it is the only way back to the recipes. */
export function CreateSpaceDialog({
  visible,
  request,
  onCreate,
  onClose,
  onClosed,
}: CreateSpaceDialogProps) {
  const strings = es.sync;
  const texts = strings.createDialog;
  const isDone = request.status === 'done';
  return (
    <AppDialog
      visible={visible}
      title={isDone ? texts.doneTitle : texts.title}
      step={isDone ? 'code' : 'intro'}
      closeLabel={strings.close}
      onRequestClose={onClose}
      onClosed={onClosed}
      overlay={<TurnstileHost topOnPhones />}
      footer={
        isDone ? (
          <DialogButton label={strings.done} onPress={onClose} />
        ) : (
          <DialogButton
            label={texts.confirm}
            busyLabel={request.status === 'pending' ? texts.pending : undefined}
            onPress={onCreate}
          />
        )
      }
    >
      {isDone ? (
        <>
          {request.isSaved ? null : (
            <Text bold role="alert">
              {texts.notSaved}
            </Text>
          )}
          <SyncCode code={request.code} />
          <Text>{strings.keepCode}</Text>
          <Text>{strings.anyoneWithCode}</Text>
          {request.isSaved ? (
            <>
              <Text className="text-muted-foreground">{texts.howToUse}</Text>
              <SyncQr code={request.code} />
            </>
          ) : null}
        </>
      ) : (
        <>
          <Text>{texts.intro}</Text>
          <Text>{strings.anyoneWithCode}</Text>
          <Text className="text-muted-foreground">{strings.staysHere}</Text>
          <FieldError
            message={
              request.status === 'failed'
                ? textOfSyncError(request.error, Platform.OS === 'web')
                : undefined
            }
          />
        </>
      )}
    </AppDialog>
  );
}
