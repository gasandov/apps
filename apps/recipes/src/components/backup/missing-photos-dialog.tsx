import { useState } from 'react';

import { AppDialog } from '@/components/app-dialog';
import { ConfirmActions } from '@/components/confirm-dialog';
import { MissingPhotos } from '@/components/recipes/missing-photos';
import { es } from '@/i18n/es';

type MissingPhotosDialogProps = Readonly<{
  visible: boolean;
  onMake: () => void;
  onClose: () => void;
}>;

/** Before a backup, if this device lacks full photos that it can download. */
export function MissingPhotosDialog({ visible, onMake, onClose }: MissingPhotosDialogProps) {
  const strings = es.backup;
  /** The backup opens a dialog of its own, once this one is gone. */
  const [isAccepted, setIsAccepted] = useState(false);
  return (
    <AppDialog
      visible={visible}
      title={strings.save}
      onRequestClose={onClose}
      onClosed={() => {
        if (isAccepted) {
          setIsAccepted(false);
          onMake();
        }
      }}
      footer={
        <ConfirmActions
          confirmLabel={strings.save}
          cancelLabel={strings.cancel}
          onConfirm={() => {
            setIsAccepted(true);
            onClose();
          }}
          onCancel={onClose}
        />
      }
    >
      <MissingPhotos before="backup" />
    </AppDialog>
  );
}
