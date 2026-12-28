import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { CardButton } from '@/components/card-button';
import { ConfirmActions } from '@/components/confirm-dialog';
import { Announcer } from '@/components/sync/announcer';
import { DialogButton } from '@/components/sync/dialog-button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { type DeletionError, textOfDeletionError } from '@/lib/sync/sync-view';

export type DeletionRequest =
  Readonly<{ status: 'idle' | 'pending' }> | Readonly<{ status: 'failed'; error: DeletionError }>;

type DeleteDataDialogProps = Readonly<{
  visible: boolean;
  request: DeletionRequest;
  /** The room said that it is done, or will be, although the answer may never have come. */
  isSpaceDeleted: boolean;
  /** Something may be missing on this device. */
  isBehind: boolean;
  /**
   * Why it can't be done from here now, if so: nothing is saved on this device, or its first sync
   * isn't done. The cloud may have the only copy then.
   */
  blockedBy?: 'notKept' | 'firstSync';
  onDelete: () => void;
  /** Instead, the person wants a copy in a file first. */
  onBackup: () => void;
  onClose: () => void;
  onClosed: () => void;
}>;

/** Says what goes and what stays, and asks before the cloud copy is deleted for all the devices. */
export function DeleteDataDialog({
  visible,
  request,
  isSpaceDeleted,
  isBehind,
  blockedBy,
  onDelete,
  onBackup,
  onClose,
  onClosed,
}: DeleteDataDialogProps) {
  const strings = es.sync;
  const texts = strings.deleteDialog;
  const { spaceDeleted } = strings.status.stopped;
  const isPending = request.status === 'pending';
  // While it is being asked, the answer is about to say it better.
  const isDone = isSpaceDeleted && !isPending;
  const isRemoved = request.status === 'failed' && request.error === 'revoked';
  const failure =
    request.status === 'failed' && !isDone && blockedBy === undefined
      ? textOfDeletionError(request.error, Platform.OS === 'web')
      : '';
  const canAsk = blockedBy === undefined && !isDone && !isRemoved;

  return (
    <AppDialog
      visible={visible}
      title={isDone ? spaceDeleted.title : texts.title}
      role="alertdialog"
      step={isDone ? 'done' : 'question'}
      onRequestClose={onClose}
      onBackdropPress={onClose}
      onClosed={onClosed}
      footer={
        canAsk ? (
          <ConfirmActions
            confirmLabel={texts.confirm}
            // Once asked, closing it doesn't undo anything.
            cancelLabel={request.status === 'idle' ? strings.cancel : strings.close}
            busyLabel={isPending ? texts.pendingLabel : undefined}
            destructive
            onConfirm={onDelete}
            onCancel={onClose}
          />
        ) : (
          <DialogButton label={strings.close} onPress={onClose} />
        )
      }
    >
      <Announcer text={failure} />
      {/* First, so that it is in view on any screen. Read aloud by the announcer. */}
      {failure === '' ? null : <Text className="text-destructive">{failure}</Text>}
      {isDone ? <Text>{spaceDeleted.detail}</Text> : null}
      {blockedBy === undefined || isDone ? null : <Text bold>{texts[blockedBy]}</Text>}
      {canAsk ? (
        <>
          {isBehind ? <Text bold>{texts.behind}</Text> : null}
          <Text>{texts.cloud}</Text>
          <Text>{texts.devices}</Text>
          <Text>{texts.pending}</Text>
          {isPending ? null : (
            <>
              <Text className="text-muted-foreground">{texts.backup}</Text>
              <HStack>
                <CardButton label={es.backup.save} onPress={onBackup} />
              </HStack>
            </>
          )}
        </>
      ) : null}
    </AppDialog>
  );
}
