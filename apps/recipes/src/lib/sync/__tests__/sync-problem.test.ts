import { MAX_RECORD, weighRecord } from '@apps/shared';

import { createAppStore } from '@/store/create-store';
import { moveToRecentlyDeleted } from '@/store/recently-deleted';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';
import type { AppSyncState } from '@/sync/sync-switch';

import {
  addDismissed,
  CODE_IN_DOUBT,
  CODE_OLD,
  type CodeState,
  delayOf,
  isDismissed,
  isUpToDate,
  nextProblem,
  NO_WAY_BACK,
  NONE_DISMISSED,
  parseDismissed,
  problemOfCode,
  problemOfMove,
  stillDismissed,
  type SyncProblem,
  textOfProblem,
  withGoogleAgain,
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
  it.each([
    'revoked',
    'spaceDeleted',
    'spaceFull',
    'partTooLarge',
    'tooManyConnections',
    'invalid',
  ] as const)('is a stop: %s', (reason) => expect(after(stopped(reason))?.kind).toBe(reason));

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
    const deleted = nextProblem(undefined, stopped('partTooLarge'), { ...SOUP, isDeleted: true });
    expect(deleted && textOfProblem(deleted, true).message).toContain('Eliminadas recientemente');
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

  const IN_DOUBT: CodeState = { codeMayBeOld: true, codeIsOld: false };
  const OLD: CodeState = { codeMayBeOld: true, codeIsOld: true };
  const GOOD: CodeState = { codeMayBeOld: false, codeIsOld: false };

  it.each([
    [CODE_IN_DOUBT, IN_DOUBT],
    [CODE_OLD, OLD],
    [CODE_OLD, IN_DOUBT], // The app was opened again.
  ])('about the code ends only with a new code: %j', (about, code) => {
    const dismissed = addDismissed([clock.key], about);
    expect(stillDismissed(dismissed, synced(), code)).toEqual([about.key]);
    expect(stillDismissed(dismissed, waiting('noConnection'), code)).toBe(dismissed);
    expect(stillDismissed(dismissed, waiting('noConnection'), GOOD)).toEqual([clock.key]);
  });

  it('about the code ends when another one is asked for, unless the old one is still kept', () => {
    const [recent, before] = [Date.now(), Date.now() - 60_000];
    const about = (code: CodeState) => stillDismissed([CODE_OLD.key], synced(), code);
    expect(about({ ...IN_DOUBT, askedAt: recent })).toBe(NONE_DISMISSED);
    expect(about({ ...IN_DOUBT, askedAt: before })).toEqual([CODE_OLD.key]);
    expect(about({ ...OLD, askedAt: recent })).toEqual([CODE_OLD.key]);
  });

  it('about a doubt does not hide that the code is old, but the other way round it does', () => {
    expect(isDismissed([CODE_IN_DOUBT.key], CODE_IN_DOUBT)).toBe(true);
    expect(isDismissed([CODE_IN_DOUBT.key], CODE_OLD)).toBe(false);
    expect(isDismissed([CODE_OLD.key], CODE_IN_DOUBT)).toBe(true);
    expect(isDismissed([CODE_OLD.key], clock)).toBe(false);
  });

  it('about the code comes at once if it is sure, and otherwise after the wait', () => {
    jest.useFakeTimers();
    expect(problemOfCode()).toBeUndefined();
    expect(problemOfCode(GOOD)).toBeUndefined();
    expect(problemOfCode(IN_DOUBT)).toBe(CODE_IN_DOUBT);
    expect(problemOfCode(OLD)).toBe(CODE_OLD);
    expect(delayOf(CODE_OLD)).toBe(0);
    expect(delayOf(CODE_OLD, Date.now() - 20_000)).toBe(40_000);
    expect(delayOf(CODE_OLD, Date.now() - 60_000)).toBe(0);
    expect(delayOf(CODE_IN_DOUBT)).toBe(5_000);
    expect(delayOf(CODE_IN_DOUBT, Date.now() - 20_000)).toBe(45_000);
    expect(delayOf(CODE_IN_DOUBT, Date.now() - 60_000)).toBe(5_000);
    jest.useRealTimers();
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
    const { photoUri: _stays, photoPickedAt: _staysToo, ...row } = store.getRow('recipes', id);
    const cells = Object.fromEntries(
      Object.entries(row).map(([cellId, value]) => [cellId, ['', value] as const]),
    );
    const left = (MAX_RECORD - weighRecord(JSON.stringify(['recipes', id]), cells)) / 4;
    store.setCell('recipes', id, 'notes', 'x'.repeat(Math.floor(left)));
    expect(findTooLarge(store)).toBeUndefined();
    store.setCell('recipes', id, 'notes', 'x'.repeat(Math.floor(left) + 1));
    expect(findTooLarge(store)).toMatchObject({ kind: 'recipe', id });
    expect(findTooLarge(store)).not.toHaveProperty('isDeleted');
    moveToRecentlyDeleted(store, id);
    expect(findTooLarge(store)).toMatchObject({ kind: 'recipe', id, isDeleted: true });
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

describe('a device without a code', () => {
  const place = (google?: CodeState['google'], code?: string): CodeState => ({
    code,
    google,
    codeMayBeOld: false,
    codeIsOld: false,
  });

  it('is told once the server says that it has no way back', () => {
    expect(problemOfCode(place('none'))).toBe(NO_WAY_BACK);
    expect(problemOfCode(place('other_device'))).toBe(NO_WAY_BACK);
    for (const good of [place(), place('this_device'), place('none', 'A')]) {
      expect(problemOfCode(good)).toBeUndefined();
    }
    expect(textOfProblem(NO_WAY_BACK, true).message).toContain('Ajustes');
  });

  it('is not told again after dismissing it, until it has one', () => {
    const dismissed = addDismissed(NONE_DISMISSED, NO_WAY_BACK);
    // The app opens and doesn't know yet, or all is synced: nothing has changed.
    for (const same of [place(), place('none'), place('other_device')]) {
      expect(stillDismissed(dismissed, synced(), same)).toBe(dismissed);
    }
    // A tab that hasn't connected since then still believes that Google opens the space.
    expect(stillDismissed(dismissed, synced(), place('this_device'))).toBe(dismissed);
    expect(stillDismissed(dismissed, CONNECTING, place('none', 'A'))).toBe(NONE_DISMISSED);
    expect(withGoogleAgain(dismissed)).toEqual(NONE_DISMISSED);
    expect(withGoogleAgain(NONE_DISMISSED)).toBe(NONE_DISMISSED);
  });
});

describe('another device that moved to the space of a Google account', () => {
  const moved = (spaceMovedAt?: number): CodeState => ({
    codeMayBeOld: false,
    codeIsOld: false,
    spaceMovedAt,
  });

  it('is told once for each time', () => {
    expect(problemOfMove()).toBeUndefined();
    expect(problemOfMove(moved())).toBeUndefined();
    const [first, second] = [problemOfMove(moved(5)), problemOfMove(moved(9))];
    if (first === undefined || second === undefined) throw new Error('No problem');
    const dismissed = addDismissed(NONE_DISMISSED, first);
    expect(stillDismissed(dismissed, synced(), moved(5))).toBe(dismissed);
    expect(isDismissed(dismissed, first)).toBe(true);
    expect(isDismissed(dismissed, second)).toBe(false);
  });

  it('says where to follow it', () => {
    const problem = { kind: 'spaceMoved', key: 'spaceMoved:5' } as const;
    expect(textOfProblem(problem, true)).not.toEqual(textOfProblem(problem, false));
    expect(textOfProblem(problem, false).message).toContain('Ajustes');
  });
});

it('is up to date only with nothing left to send, to get or to solve', () => {
  expect(isUpToDate(synced())).toBe(true);
  expect(isUpToDate(synced({ heldUntil: 5 }))).toBe(true);
  for (const state of [
    synced({ isWorking: true }),
    synced({ recipesLeft: 1 }),
    synced({ hasProblem: true }),
    CONNECTING,
    HIDDEN,
    stopped('revoked'),
  ]) {
    expect(isUpToDate(state)).toBe(false);
  }
});
