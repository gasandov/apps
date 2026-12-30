import { Text } from '@/components/ui/text';
import { useHasPreviousPhotos } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';

type PreviousPhotosNoteProps = Readonly<{
  /** What the person is about to do, which says what becomes of them. */
  before: keyof typeof es.previousPhotos.lostBy;
}>;

/** Inside a dialog, before something after which «Fotos anteriores» is empty here. */
export function PreviousPhotosNote({ before }: PreviousPhotosNoteProps) {
  return useHasPreviousPhotos() ? <Text>{es.previousPhotos.lostBy[before]}</Text> : null;
}
