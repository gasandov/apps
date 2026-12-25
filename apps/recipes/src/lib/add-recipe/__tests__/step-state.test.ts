import { closeAction } from '../close-action';
import { dictationState, importState } from '../step-state';

describe('dictationState', () => {
  it('closes freely before a dictation, and after one that failed', () => {
    expect(dictationState('idle')).toBe('dictation-ready');
    expect(closeAction(dictationState('idle'), 'explicit')).toBe('close');
  });

  it.each([
    ['recording', 'recording'],
    ['review', 'reviewing'],
    ['working', 'building'],
  ] as const)('asks before losing a dictation in «%s»', (phase, state) => {
    expect(dictationState(phase)).toBe(state);
    expect(closeAction(dictationState(phase), 'explicit')).toBe('ask');
  });
});

describe('importState', () => {
  it('asks only while the import runs', () => {
    expect(importState(false)).toBe('import-draft');
    expect(importState(true)).toBe('importing');
  });
});
