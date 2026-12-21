import {
  IMPORT_AUDIO_TYPES,
  IMPORT_IMAGE_TYPES,
  IMPORT_VIDEO_TYPES,
  MAX_IMPORT_AUDIO_BYTES,
  MAX_IMPORT_IMAGE_BYTES,
  MAX_IMPORT_VIDEO_BYTES,
} from '@apps/shared';

export type ImportKind = 'image' | 'video' | 'audio';

export type FileProblem = 'type' | 'too_big';

const RULES: Readonly<
  Record<ImportKind, Readonly<{ types: readonly string[]; maxBytes: number }>>
> = {
  image: { types: IMPORT_IMAGE_TYPES, maxBytes: MAX_IMPORT_IMAGE_BYTES },
  video: { types: IMPORT_VIDEO_TYPES, maxBytes: MAX_IMPORT_VIDEO_BYTES },
  audio: { types: IMPORT_AUDIO_TYPES, maxBytes: MAX_IMPORT_AUDIO_BYTES },
};

/** Checks a picked file against the API limits before uploading; undefined means it is fine. */
export function fileProblem(
  kind: ImportKind,
  type: string,
  bytes: number,
): FileProblem | undefined {
  const { types, maxBytes } = RULES[kind];
  if (!types.includes(type)) return 'type';
  return bytes > maxBytes ? 'too_big' : undefined;
}
