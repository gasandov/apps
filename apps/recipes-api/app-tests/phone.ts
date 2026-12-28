import { randomUUID } from 'node:crypto';

/**
 * Stands in for the only modules that the app's sync code needs from a phone or a browser (see
 * `vitest.config.ts`). The tests give their own surroundings, so the last two only have to exist.
 */
export const newId = (): string => randomUUID();
export const AppState = {};
export const deviceStorage = {};
