/**
 * Most people don't sync, so what connects is loaded only when it is turned on.
 * It is alone here because Jest can't run `import()`: tests replace this file.
 */
export const loadSyncCode = async () => (await import('./app-connection')).createAppConnection;
