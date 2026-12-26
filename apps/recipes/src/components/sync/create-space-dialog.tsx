import { AppDialog } from '@/components/app-dialog';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { FieldError } from '@/components/recipes/form-field';
import { SyncCode } from '@/components/sync/sync-code';
import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import type { SpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';

type CreateSpaceDialogProps = Readonly<{
  visible: boolean;
  request: SpaceRequest;
  onCreate: () => void;
  onClose: () => void;
}>;

/** Says what a code is, asks for one, and then shows it: it is the only way back to the recipes. */
export function CreateSpaceDialog({ visible, request, onCreate, onClose }: CreateSpaceDialogProps) {
  const strings = es.sync;
  const texts = strings.createDialog;
  const isDone = request.status === 'done';
  const isPending = request.status === 'pending';
  return (
    <AppDialog
      visible={visible}
      title={isDone ? texts.doneTitle : texts.title}
      step={isDone ? 'code' : 'intro'}
      closeLabel={strings.close}
      onRequestClose={onClose}
      overlay={<TurnstileHost topOnPhones />}
      footer={
        isDone ? (
          <Button className="min-h-12" onPress={onClose}>
            <ButtonText className="shrink text-center">{strings.done}</ButtonText>
          </Button>
        ) : (
          <Button className="min-h-12" isDisabled={isPending} onPress={onCreate}>
            <ButtonText className="shrink text-center">
              {isPending ? texts.pending : texts.confirm}
            </ButtonText>
          </Button>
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
          {request.isSaved ? <Text className="text-muted-foreground">{texts.howToUse}</Text> : null}
        </>
      ) : (
        <>
          <Text>{texts.intro}</Text>
          <Text>{strings.anyoneWithCode}</Text>
          <Text className="text-muted-foreground">{strings.staysHere}</Text>
          <FieldError
            message={request.status === 'failed' ? strings.errors[request.error] : undefined}
          />
        </>
      )}
    </AppDialog>
  );
}
