import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { CardButton } from '@/components/card-button';
import { ConfirmActions } from '@/components/confirm-dialog';
import { MissingPhotos } from '@/components/recipes/missing-photos';
import { PreviousPhotosNote } from '@/components/recipes/previous-photos-note';
import { Announcer } from '@/components/sync/announcer';
import { DialogButton } from '@/components/sync/dialog-button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { type DeletionError, textOfDeletionError } from '@/lib/sync/sync-view';

/** `id`: the membership that the person was asked about. For another one it says nothing. */
export type DeletionRequest =
  | Readonly<{ status: 'idle'; id?: string }>
  | Readonly<{ status: 'pending' | 'done'; id: string }>
  | Readonly<{
      status: 'failed';
      id: string;
      error: DeletionError;
      /** The server said that it isn't done yet, and nothing since then says that it is. */
      isUnfinished: boolean;
    }>;

/** `before` is the request that failed before this one, if any. */
export function failedDeletion(
  id: string,
  error: DeletionError,
  before: DeletionRequest,
): DeletionRequest {
  const wasUnfinished = before.status === 'failed' && before.isUnfinished;
  const isUnfinished = error === 'unavailable' || (wasUnfinished && error !== 'revoked');
  return { status: 'failed', id, error, isUnfinished };
}

type DeleteDataDialogProps = Readonly<{
  visible: boolean;
  request: DeletionRequest;
  /** The room said that it is done, or will be, or another tab did it. There is nothing left to ask. */
  isSpaceDeleted: boolean;
  /** False once another tab has left the space. */
  isMember: boolean;
  /** The space has a Google account, or nobody knows yet. It won't open the copy any more either. */
  mayHaveGoogle: boolean;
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
  isMember,
  mayHaveGoogle,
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
  // Once it is done the dialog closes, and doesn't change meanwhile.
  const isPending = request.status === 'pending' || request.status === 'done';
  // While it is being asked, the answer is about to say it better.
  const isDone = isSpaceDeleted && !isPending;
  const hasLeft = !isMember && !isPending && !isDone;
  const isRemoved = request.status === 'failed' && request.error === 'revoked';
  const isWeb = Platform.OS === 'web';
  function failureText(): string {
    if (hasLeft) {
      return textOfDeletionError('not_member', isWeb);
    }
    return request.status === 'failed' && !isDone && blockedBy === undefined
      ? textOfDeletionError(request.error, isWeb)
      : '';
  }
  const failure = failureText();
  const isBlocked = blockedBy !== undefined && !isDone && !hasLeft;
  const canAsk = !isBlocked && !isDone && !isRemoved && !hasLeft;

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
      {/* The detail says to disconnect, which another tab may have done. */}
      {isDone ? <Text>{isMember ? spaceDeleted.detail : strings.deleted}</Text> : null}
      {isBlocked ? <Text bold>{texts[blockedBy]}</Text> : null}
      {canAsk ? (
        <>
          {isBehind ? <Text bold>{texts.behind}</Text> : null}
          <MissingPhotos before="delete" />
          <PreviousPhotosNote before="delete" />
          <Text>{mayHaveGoogle ? texts.cloudWithGoogle : texts.cloud}</Text>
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
