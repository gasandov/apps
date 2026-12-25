import { type AddRecipeState, closeAction } from '../close-action';
import {
  addRecipeDialog,
  type AddRecipeDialogState,
  type AddRecipeEvent,
  type AddRecipeStep,
  asksBeforeLeaving,
  CLOSED,
  leaveQuestion,
} from '../dialog-state';

const STATES: readonly (readonly [AddRecipeState, AddRecipeStep])[] = [
  ['choosing', 'choose'],
  ['dictation-ready', 'dictate'],
  ['import-draft', 'import'],
  ['importing', 'import'],
  ['recording', 'dictate'],
  ['reviewing', 'dictate'],
  ['building', 'dictate'],
];
const BUSY = STATES.filter(([activity]) => closeAction(activity, 'explicit') === 'ask');
const IDLE_STEPS = STATES.filter(
  ([activity, step]) => step !== 'choose' && closeAction(activity, 'explicit') === 'close',
);

function run(...events: readonly AddRecipeEvent[]): AddRecipeDialogState {
  return events.reduce(addRecipeDialog, CLOSED);
}

function during(activity: AddRecipeState, step: AddRecipeStep): AddRecipeDialogState {
  return run({ type: 'open', step }, { type: 'report', activity });
}

const X: AddRecipeEvent = { type: 'leave', to: 'close', request: 'explicit' };
const OUTSIDE: AddRecipeEvent = { type: 'leave', to: 'close', request: 'outside' };
const BACK: AddRecipeEvent = { type: 'leave', to: 'back', request: 'explicit' };

describe('opening', () => {
  it.each(['choose', 'import', 'dictate'] as const)('opens at %s, doing nothing yet', (step) => {
    const state = run({ type: 'open', step });
    expect(state).toMatchObject({ visible: true, step, asking: null });
    expect(closeAction(state.activity, 'outside')).toBe('close');
  });

  it('ignores a second opening', () => {
    const recording = during('recording', 'dictate');
    expect(addRecipeDialog(recording, { type: 'open', step: 'import' })).toBe(recording);
  });

  it('starts clean after closing', () => {
    const closed = addRecipeDialog(during('import-draft', 'import'), X);
    expect(addRecipeDialog(closed, { type: 'open', step: 'choose' })).toEqual(
      run({ type: 'open', step: 'choose' }),
    );
  });
});

describe('closed', () => {
  it.each<AddRecipeEvent>([
    X,
    OUTSIDE,
    BACK,
    { type: 'report', activity: 'recording' },
    { type: 'confirm' },
  ])('ignores %j', (event) => {
    expect(addRecipeDialog(CLOSED, event)).toBe(CLOSED);
  });
});

describe('leaving', () => {
  it.each(STATES)('follows the closing table while %s', (activity, step) => {
    const state = during(activity, step);
    for (const event of [X, OUTSIDE] as const) {
      const action = closeAction(activity, event === X ? 'explicit' : 'outside');
      expect(addRecipeDialog(state, event)).toEqual({
        ...state,
        visible: action !== 'close',
        asking: action === 'ask' ? 'close' : null,
      });
    }
  });

  it.each(IDLE_STEPS)('goes back to the choices from %s', (activity, step) => {
    expect(addRecipeDialog(during(activity, step), BACK)).toEqual(
      run({ type: 'open', step: 'choose' }),
    );
  });

  it.each(BUSY)('asks before going back from %s', (activity, step) => {
    const asked = addRecipeDialog(during(activity, step), BACK);
    expect(asked).toMatchObject({ visible: true, step, activity, asking: 'back' });
    expect(addRecipeDialog(asked, { type: 'confirm' })).toEqual(
      run({ type: 'open', step: 'choose' }),
    );
  });
});

describe('the question', () => {
  const recording = during('recording', 'dictate');
  const asked = addRecipeDialog(recording, X);

  it('goes on as before when the user stays', () => {
    expect(addRecipeDialog(asked, { type: 'stay' })).toEqual(recording);
  });

  it('closes when the user confirms', () => {
    expect(addRecipeDialog(asked, { type: 'confirm' }).visible).toBe(false);
  });

  it('stays when the recording reaches its limit meanwhile', () => {
    const reviewing = addRecipeDialog(asked, { type: 'report', activity: 'reviewing' });
    expect(reviewing).toMatchObject({ activity: 'reviewing', asking: 'close' });
  });

  it('goes away when there is nothing left to lose', () => {
    const importing = addRecipeDialog(during('importing', 'import'), X);
    const failed = addRecipeDialog(importing, { type: 'report', activity: 'import-draft' });
    expect(failed).toMatchObject({ visible: true, asking: null });
  });

  it('does not change when the user asks to leave another way', () => {
    expect(addRecipeDialog(asked, BACK)).toBe(asked);
  });
});

describe('asksBeforeLeaving', () => {
  it('is true only while there is something to lose', () => {
    const asking = STATES.filter(([activity, step]) => asksBeforeLeaving(during(activity, step)));
    expect(asking).toEqual(BUSY);
    const closed = addRecipeDialog(during('recording', 'dictate'), { type: 'finish' });
    expect(asksBeforeLeaving(closed)).toBe(false);
  });
});

describe('finish', () => {
  it.each(BUSY)('closes without asking while %s', (activity, step) => {
    expect(addRecipeDialog(during(activity, step), { type: 'finish' }).visible).toBe(false);
  });
});

describe('leaveQuestion', () => {
  it('asks about the recording until it is sent', () => {
    expect(BUSY.map(([activity]) => leaveQuestion(activity))).toEqual([
      'importing',
      'recording',
      'recording',
      'building',
    ]);
  });
});
