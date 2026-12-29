import type { MissingField } from '@apps/shared';

import type { RecipeDraft } from '../recipe-draft';
import type { SourceType } from '@/store/recipes';

import { parseImportedDraft } from './parse-imported-draft';
import { waitingDraft } from './waiting-draft';

/** An imported draft waiting to be reviewed in "Nueva receta". */
export type ImportedDraft = Readonly<{
  draft: RecipeDraft;
  /** What the import could not find, to highlight in the form. */
  missing: readonly MissingField[];
  sourceType: SourceType;
}>;

let pending: ImportedDraft | undefined;

/**
 * Leaves an imported draft for "Nueva receta" to pick up on the next screen. On web that screen may
 * fail to load, after a deploy or with no network, and it takes loading the page again to open it.
 * So the draft is also kept in the tab until the form asks for it.
 */
export function setImportedDraft(imported: ImportedDraft): void {
  pending = imported;
  waitingDraft.write(JSON.stringify(imported));
}

/**
 * The draft that is waiting, if any. It stays in memory: React may render a screen more than once while
 * it opens. The tab's copy goes, as the form is here: if it can't show the draft, it must open without it
 * when the page loads again.
 */
export function peekImportedDraft(): ImportedDraft | undefined {
  if (pending === undefined) {
    const text = waitingDraft.read();
    pending = text === null ? undefined : parseImportedDraft(text);
  }
  waitingDraft.clear();
  return pending;
}

/** Takes the imported draft, if any; it is handed over once. */
export function takeImportedDraft(): ImportedDraft | undefined {
  const imported = peekImportedDraft();
  pending = undefined;
  return imported;
}
