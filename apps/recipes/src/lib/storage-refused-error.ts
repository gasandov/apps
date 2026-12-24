/** The browser gives the app no storage at all, so nothing can be read or saved. */
export class StorageRefusedError extends Error {
  constructor(cause?: unknown) {
    super('The browser refuses to store data.', { cause });
    this.name = 'StorageRefusedError';
  }
}
