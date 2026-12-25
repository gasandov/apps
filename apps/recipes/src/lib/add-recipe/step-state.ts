import type { DictationPhase } from '../voice/dictation';
import type { AddRecipeState } from './close-action';

/**
 * `idle` is also where a dictation ends when it fails (daily limit, no permission, nothing heard…).
 * By then its recording is deleted, so there is nothing to lose and closing doesn't ask.
 */
const DICTATION_STATES: Readonly<Record<DictationPhase, AddRecipeState>> = {
  idle: 'dictation-ready',
  recording: 'recording',
  review: 'reviewing',
  working: 'building',
};

/** What a dictation means for closing the dialog. */
export function dictationState(phase: DictationPhase): AddRecipeState {
  return DICTATION_STATES[phase];
}

/** The same for an import. A failed one is a draft again: what the user entered is still there. */
export function importState(pending: boolean): AddRecipeState {
  return pending ? 'importing' : 'import-draft';
}
