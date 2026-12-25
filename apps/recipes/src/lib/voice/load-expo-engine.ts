/**
 * Loads the speech library when a dictation starts. Expo Go doesn't have it, and importing it
 * from a part of the app that is always there would stop the whole app.
 */
export function loadExpoEngine() {
  return import('./expo-engine');
}
