import { type AddRecipeState, type CloseAction, closeAction } from '../close-action';

// A Record, so a new state doesn't compile until its row is tested too.
const EXPECTED: Record<AddRecipeState, { outside: CloseAction; explicit: CloseAction }> = {
  choosing: { outside: 'close', explicit: 'close' },
  'dictation-ready': { outside: 'close', explicit: 'close' },
  'import-draft': { outside: 'close', explicit: 'close' },
  importing: { outside: 'ignore', explicit: 'ask' },
  recording: { outside: 'ignore', explicit: 'ask' },
  reviewing: { outside: 'ignore', explicit: 'ask' },
  building: { outside: 'ignore', explicit: 'ask' },
};

// Object.entries would turn the states into plain strings.
const STATES: readonly AddRecipeState[] = [
  'choosing',
  'dictation-ready',
  'import-draft',
  'importing',
  'recording',
  'reviewing',
  'building',
];

describe('closeAction', () => {
  it('tests every state', () => {
    expect([...STATES].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  describe.each(STATES)('%s', (state) => {
    it('answers a tap outside', () => {
      expect(closeAction(state, 'outside')).toBe(EXPECTED[state].outside);
    });

    it('answers X, Escape and Android back', () => {
      expect(closeAction(state, 'explicit')).toBe(EXPECTED[state].explicit);
    });
  });
});
