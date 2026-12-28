import { MAX_RECORD, weighRecord } from '@apps/shared';

import { createAppStore } from '@/store/create-store';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';
import type { AppSyncState } from '@/sync/sync-switch';

import {
  addDismissed,
  CODE_IN_DOUBT,
  nextProblem,
  NONE_DISMISSED,
  parseDismissed,
  stillDismissed,
  type SyncProblem,
  textOfProblem,
} from '../sync-problem';
import { findTooLarge } from '../too-large';

const synced = (
  change: Partial<Extract<AppSyncState, { status: 'synced' }>> = {},
): AppSyncState => ({
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
  ...change,
});
type Reason<Status> =
  Extract<AppSyncState, { status: Status }> extends { reason: infer R } ? R : never;
const waiting = (reason: 'wrongClock' | 'noConnection' | 'dailyChanges'): AppSyncState => ({
  status: 'waiting',
  reason,
  retryAt: 1,
});
const stopped = (reason: Reason<'stopped'>): AppSyncState => ({ status: 'stopped', reason });
const CONNECTING: AppSyncState = { status: 'connecting' };
const HIDDEN: AppSyncState = { status: 'waiting', reason: 'hidden', retryAt: undefined };
const SOUP = { kind: 'recipe', id: 'a', title: 'Sopa' } as const;

/** The problem after going through these states. */
const after = (...states: readonly AppSyncState[]) =>
  states.reduce<SyncProblem | undefined>(
    (now, state) => nextProblem(now, state, undefined),
    undefined,
  );

describe('the problem that needs the person', () => {
  it.each(['revoked', 'spaceFull', 'partTooLarge', 'tooManyConnections', 'invalid'] as const)(
    'is a stop: %s',
    (reason) => expect(after(stopped(reason))?.kind).toBe(reason),
  );

  it('is a wrong clock, or a page to reload', () => {
    expect(after(waiting('wrongClock'))?.kind).toBe('wrongClock');
    expect(after({ status: 'waiting', reason: 'notLoaded', retryAt: 1 })?.kind).toBe('notLoaded');
  });

  it('is nothing that passes by itself', () => {
    const passing: AppSyncState[] = [
      { status: 'off' },
      CONNECTING,
      HIDDEN,
      waiting('noConnection'),
      waiting('dailyChanges'),
      { status: 'waiting', reason: 'serverBusy', retryAt: 1 },
      { status: 'waiting', reason: 'adjusting', retryAt: 1 },
      { status: 'waiting', reason: 'dailyConnections', retryAt: 1 },
      { status: 'firstSync', done: 0, total: 0, hasProblem: true },
      synced({ hasProblem: true }),
      synced({ heldUntil: 1 }),
      stopped('mockRecipes'),
    ];
    passing.forEach((state) => expect(after(state)).toBeUndefined());
  });

  it('is the same one while it tries again, so its notice does not blink', () => {
    const first = after(waiting('wrongClock'));
    const states = [CONNECTING, waiting('wrongClock'), HIDDEN, CONNECTING, waiting('wrongClock')];
    const last = states.reduce((now, state) => nextProblem(now, state, undefined), first);
    expect(last).toBe(first);
  });

  it('ends once it is over, or another one takes its place', () => {
    expect(after(waiting('wrongClock'), CONNECTING, synced())).toBeUndefined();
    expect(after(waiting('wrongClock'), waiting('noConnection'))).toBeUndefined();
    expect(after(stopped('revoked'), { status: 'off' }, CONNECTING)).toBeUndefined();
    expect(after(waiting('wrongClock'), CONNECTING, stopped('spaceFull'))?.kind).toBe('spaceFull');
  });

  it('is another one for each recipe that is too large, and not a full space', () => {
    const [soup, flan] = [SOUP, { ...SOUP, id: 'b', title: 'Flan' }].map((tooLarge) =>
      nextProblem(undefined, stopped('spaceFull'), tooLarge),
    );
    expect(soup).toMatchObject({ kind: 'longText', tooLarge: SOUP });
    expect(new Set([soup?.key, flan?.key, after(stopped('spaceFull'))?.key]).size).toBe(3);
  });

  it('has a text that names the recipe, or the page only on web', () => {
    const soup = nextProblem(undefined, stopped('partTooLarge'), SOUP);
    expect(soup && textOfProblem(soup, true).title).toBe('«Sopa» tiene un texto demasiado largo');
    const notLoaded = { kind: 'notLoaded', key: 'notLoaded' } as const;
    expect(textOfProblem(notLoaded, true).message).toContain('página');
    expect(textOfProblem(notLoaded, false).message).not.toContain('página');
  });
});

describe('a dismissed notice', () => {
  const clock = { kind: 'wrongClock', key: 'wrongClock' } as const;
  const full = { kind: 'spaceFull', key: 'spaceFull' } as const;
  const both = addDismissed(addDismissed(NONE_DISMISSED, clock), full);

  it('stays so until everything is synced', () => {
    const others = [
      CONNECTING,
      waiting('noConnection'),
      stopped('tooManyConnections'),
      { status: 'firstSync', done: 0, total: 0, hasProblem: false } as const,
      synced({ isWorking: true }),
      synced({ hasProblem: true }),
    ];
    others.forEach((state) => expect(stillDismissed(both, state)).toBe(both));
    expect(stillDismissed(both, synced())).toBe(NONE_DISMISSED);
  });

  it('may show again if the server let the device in, when it was about that', () => {
    expect(stillDismissed(both, stopped('spaceFull'))).toEqual(['spaceFull']);
    expect(stillDismissed(['wrongClock'], stopped('spaceFull'))).toBe(NONE_DISMISSED);
    const longText = ['longText:a'];
    expect(stillDismissed(longText, stopped('spaceFull'))).toBe(longText);
  });

  it('about the code ends only with a new code', () => {
    const dismissed = addDismissed([clock.key], CODE_IN_DOUBT);
    expect(stillDismissed(dismissed, synced(), true)).toEqual([CODE_IN_DOUBT.key]);
    expect(stillDismissed(dismissed, waiting('noConnection'), true)).toBe(dismissed);
    expect(stillDismissed(dismissed, waiting('noConnection'))).toEqual([clock.key]);
  });

  it('is kept once, and not many of them', () => {
    expect(addDismissed(both, clock)).toBe(both);
    const many = Array.from({ length: 50 }, (_, index) => ({ ...full, key: `${index}` }));
    const kept = many.reduce(addDismissed, NONE_DISMISSED);
    expect(kept).toHaveLength(20);
    expect(kept.at(-1)).toBe('49');
    expect(parseDismissed(kept)).toEqual(kept);
    expect(parseDismissed({ a: 1 })).toEqual([]);
    expect(parseDismissed([1, 'a'])).toEqual(['a']);
  });
});

describe('what is too large', () => {
  const LONG = 'x'.repeat(130_000);
  function storeWith(...inputs: Parameters<typeof pastaInput>[0][]) {
    const store = createAppStore();
    const deps = testDeps();
    const ids = inputs.map((input) => addRecipe(store, pastaInput(input), deps));
    return { store, ids };
  }

  it('is nothing if every text fits', () => {
    expect(findTooLarge(storeWith({}, { notes: 'x'.repeat(100_000) }).store)).toBeUndefined();
  });

  it('is measured as the server does, to the last character', () => {
    const { store, ids } = storeWith({});
    const [id = ''] = ids;
    store.setCell('recipes', id, 'notes', '');
    const { photoUri: _stays, ...row } = store.getRow('recipes', id);
    const cells = Object.fromEntries(
      Object.entries(row).map(([cellId, value]) => [cellId, ['', value] as const]),
    );
    const left = (MAX_RECORD - weighRecord(JSON.stringify(['recipes', id]), cells)) / 4;
    store.setCell('recipes', id, 'notes', 'x'.repeat(Math.floor(left)));
    expect(findTooLarge(store)).toBeUndefined();
    store.setCell('recipes', id, 'notes', 'x'.repeat(Math.floor(left) + 1));
    expect(findTooLarge(store)).toMatchObject({ kind: 'recipe', id });
  });

  it('counts bytes, not characters', () => {
    // As JSON, a control character takes 6 bytes.
    expect(findTooLarge(storeWith({ notes: '\u0001'.repeat(25_000) }).store)?.kind).toBe('recipe');
    expect(findTooLarge(storeWith({ notes: 'ñ'.repeat(70_000) }).store)?.kind).toBe('recipe');
    expect(findTooLarge(storeWith({ notes: 'n'.repeat(70_000) }).store)).toBeUndefined();
  });

  it('is found in a step or an ingredient, by the name of its recipe', () => {
    const { store, ids } = storeWith({}, { title: 'Sopa', steps: ['Corta.', LONG] });
    expect(findTooLarge(store)).toEqual({ kind: 'recipe', id: ids[1], title: 'Sopa' });
  });

  it('is the heaviest', () => {
    const { store } = storeWith(
      { title: 'Sopa', notes: LONG },
      { title: 'Flan', notes: `${LONG}x` },
    );
    expect(findTooLarge(store)).toMatchObject({ title: 'Flan' });
  });

  it('may be outside the recipes, but not in what never syncs', () => {
    const { store } = storeWith({});
    store.setRow('chefMessages', 'a', { content: LONG });
    store.setCell('recipes', store.getRowIds('recipes')[0] ?? '', 'photoUri', LONG);
    expect(findTooLarge(store)).toBeUndefined();
    store.setValue('pantryStaples', LONG);
    expect(findTooLarge(store)).toEqual({ kind: 'other' });
    store.delValue('pantryStaples').setRow('groceryItems', 'a', { ingredientName: LONG });
    expect(findTooLarge(store)).toEqual({ kind: 'other' });
  });
});
