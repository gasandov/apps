import type { RecipeDraft } from '../recipe-draft';

let pending: RecipeDraft | undefined;

/** Leaves an imported draft for "Nueva receta" to pick up on the next screen. */
export function setImportedDraft(draft: RecipeDraft): void {
  pending = draft;
}

/** Takes the imported draft, if any; it is handed over once. */
export function takeImportedDraft(): RecipeDraft | undefined {
  const draft = pending;
  pending = undefined;
  return draft;
}
