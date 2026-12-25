import * as engine from './expo-engine';

/**
 * Web: part of the main file. A separate one would be gone for a tab that stays open while a new
 * version is published.
 */
export function loadExpoEngine() {
  return Promise.resolve(engine);
}
