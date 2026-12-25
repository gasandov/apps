import type { MissingField } from '@apps/shared';

import type { RecipeDraft } from '../recipe-draft';
import type { SourceType } from '@/store/recipes';

/** An imported draft waiting to be reviewed in "Nueva receta". */
export type ImportedDraft = Readonly<{
  draft: RecipeDraft;
  /** What the import could not find, to highlight in the form. */
  missing: readonly MissingField[];
  sourceType: SourceType;
}>;

let pending: ImportedDraft | undefined;

/** Leaves an imported draft for "Nueva receta" to pick up on the next screen. */
export function setImportedDraft(imported: ImportedDraft): void {
  pending = imported;
}

/** The draft that is waiting, if any. It stays: React may render a screen more than once while it opens. */
export function peekImportedDraft(): ImportedDraft | undefined {
  return pending;
}

/** Takes the imported draft, if any; it is handed over once. */
export function takeImportedDraft(): ImportedDraft | undefined {
  const imported = pending;
  pending = undefined;
  return imported;
}
