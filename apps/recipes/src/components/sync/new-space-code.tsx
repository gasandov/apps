import { SyncCode } from '@/components/sync/sync-code';
import { SyncQr } from '@/components/sync/sync-qr';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';

type NewSpaceCodeProps = Readonly<{
  code: string;
  /** Without it this device isn't in the space, and the code is nowhere else. */
  isSaved: boolean;
  /** What the code is for, and why to save it. */
  keepText: string;
}>;

/** The first code of a space, for the dialog that has just created it. */
export function NewSpaceCode({ code, isSaved, keepText }: NewSpaceCodeProps) {
  const texts = es.sync.createDialog;
  return (
    <>
      {isSaved ? null : (
        <Text bold role="alert">
          {texts.notSaved}
        </Text>
      )}
      <SyncCode code={code} />
      <Text>{keepText}</Text>
      <Text>{es.sync.anyoneWithCode}</Text>
      {isSaved ? (
        <>
          <Text className="text-muted-foreground">{texts.howToUse}</Text>
          <SyncQr code={code} />
        </>
      ) : null}
    </>
  );
}
