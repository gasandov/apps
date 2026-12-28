/** Phones: a screen never fails to load there, so the draft only waits in memory. */
export const waitingDraft = {
  read: (): string | null => null,
  write: (_text: string): void => undefined,
  clear: (): void => undefined,
};
