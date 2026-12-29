import { addBackEntry, type RemoveBackEntry } from './back-entry';

/** The dialog's entry in the browser's history, which only one press can take to go to the form. */
export function createDialogEntry() {
  let current: RemoveBackEntry | undefined;
  return {
    /** Each time the dialog opens. Returns how to remove the entry when it closes. */
    add(onBack: () => boolean): () => void {
      const remove = addBackEntry(onBack);
      current = remove;
      return () => void remove();
    },
    /** How to remove it, or undefined if it was taken since the dialog opened. */
    take(): RemoveBackEntry | undefined {
      const taken = current;
      current = undefined;
      return taken;
    },
  };
}
