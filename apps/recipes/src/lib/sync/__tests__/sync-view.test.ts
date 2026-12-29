import { es } from '@/i18n/es';
import type { StorageStatus } from '@/store/device-storage';
import type { SyncState } from '@/sync/connection';
import type { StopReason, WaitReason } from '@/sync/policy';
import type { AppSyncState } from '@/sync/sync-switch';

import {
  addLostRecipes,
  lostRecipesNow,
  lostRecipesText,
  parseLostRecipes,
} from '../lost-recipes-text';
import type { MembershipState } from '../membership';
import { createSyncAccess } from '../sync-access';
import {
  textOfDeletionError,
  textOfReplaceError,
  textOfStorage,
  textOfSyncError,
  viewOfSync,
  whyCannotStart,
} from '../sync-view';

type Synced = Extract<SyncState, { status: 'synced' }>;
const synced = (change: Partial<Synced> = {}): Synced => ({
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
  ...change,
});
const AT = new Date(2027, 0, 3, 18, 5).getTime();
const see = (
  state: AppSyncState,
  {
    storageStatus = 'ok',
    isOnline = true,
    isWeb = true,
    tooLarge,
    isMoving,
    now = AT,
  }: Partial<Parameters<typeof viewOfSync>[1]> = {},
) => viewOfSync(state, { storageStatus, isOnline, isWeb, tooLarge, isMoving, now });

it('says after a failed new code whether the one before is still good', () => {
  const { inDoubt, unchanged } = es.sync.replaceDialog;
  const say = (
    error: Parameters<typeof textOfReplaceError>[0],
    codeMayBeOld: boolean,
    codeIsOld = false,
  ) => textOfReplaceError(error, { codeMayBeOld, codeIsOld, isWeb: false });
  expect(say('offline', true)).toContain(inDoubt);
  expect(say('offline', true)).not.toContain(unchanged);
  expect(say('busy', false)).toContain(unchanged);
  expect(say('storage', false)).toContain(es.sync.errors.storage.phone);
  // Nothing to wait for once the server has said it.
  const { isOld } = es.sync.replaceDialog;
  expect(say('offline', true, true)).toBe(`${es.sync.errors.offline} ${isOld}`);
  expect(say('code_in_doubt', true, true)).toBe(isOld);
  expect(say('revoked', true, true)).toBe(es.sync.status.stopped.revoked.detail);
  // A device that had none has no old one to talk about.
  const { notReceived, noneMade } = es.sync.replaceDialog;
  const sayWithout = (error: Parameters<typeof textOfReplaceError>[0]) =>
    textOfReplaceError(error, {
      codeMayBeOld: false,
      codeIsOld: false,
      hasNoCode: true,
      isWeb: false,
    });
  expect(sayWithout('unavailable')).toBe(`${es.sync.errors.unavailable} ${notReceived}`);
  expect(sayWithout('daily_limit')).toBe(`${es.sync.errors.daily_limit} ${noneMade}`);
  // These two know no more of the code.
  expect(say('code_in_doubt', true)).toBe(es.sync.errors.code_in_doubt);
  expect(say('revoked', true)).toBe(es.sync.status.stopped.revoked.detail);
});

const WAIT_REASONS: Record<WaitReason | 'notLoaded', true> = {
  noConnection: true,
  serverBusy: true,
  adjusting: true,
  dailyChanges: true,
  dailyConnections: true,
  wrongClock: true,
  notLoaded: true,
};
const STOP_REASONS: Record<StopReason, true> = {
  revoked: true,
  spaceDeleted: true,
  spaceFull: true,
  tooManyConnections: true,
  partTooLarge: true,
  invalid: true,
  mockRecipes: true,
};

it('says «Sincronizado» only when all is in the cloud and on this device', () => {
  expect(see(synced())).toMatchObject({ look: 'good', title: 'Sincronizado', canRetry: false });
  const statuses: StorageStatus[] = ['saveFailed', 'memoryOnly', 'refused'];
  const others = [
    see(synced({ isWorking: true })),
    see(synced({ recipesLeft: 1 })),
    see(synced({ heldUntil: AT })),
    see(synced({ hasProblem: true })),
    see(synced(), { isOnline: false }),
    ...statuses.map((storageStatus) => see(synced(), { storageStatus })),
    see({ status: 'off' }),
    see({ status: 'connecting' }),
    see({ status: 'firstSync', done: 5, total: 5, hasProblem: false }),
  ];
  for (const { look, title } of others) {
    expect(look).not.toBe('good');
    expect(title).not.toBe('Sincronizado');
  }
});

it('says the worst first', () => {
  const all = { isWorking: true, recipesLeft: 2, heldUntil: AT };
  expect(see(synced({ ...all, hasProblem: true })).title).toBe('Faltan cambios por sincronizar');
  expect(see(synced(all)).detail).toBe('Faltan 2 recetas por subir.');
  expect(see(synced({ recipesLeft: 1 })).detail).toBe('Falta 1 receta por subir.');
  expect(see(synced({ heldUntil: AT })).extra).toMatch(/2027.*6:05/);
});

it('reads nothing aloud at each exchange, nor what changes all the time', () => {
  expect(see(synced({ isWorking: true })).announcement).toBeUndefined();
  expect(see(synced({ recipesLeft: 3 })).announcement).toBeUndefined();
  expect(see({ status: 'connecting' }).announcement).toBeUndefined();
  const first = (done: number) =>
    see({ status: 'firstSync', done, total: 9, hasProblem: false }).announcement;
  expect(first(1)).toBe(first(2));
  const waiting = (retryAt: number) =>
    see({ status: 'waiting', reason: 'noConnection', retryAt }).announcement;
  expect(waiting(AT)).toBe(waiting(AT + 3_600_000));
});

it('shows how the first sync goes, and that it has a problem', () => {
  const state = { status: 'firstSync', done: 2, total: 9, hasProblem: false } as const;
  expect(see(state).extra).toBe('Recetas subidas: 2 de 9');
  expect(see({ ...state, total: 0 }).extra).toBeUndefined();
  expect(see(state).look).toBe('working');
  expect(see({ ...state, hasProblem: true }).look).toBe('warning');
});

it('says that the first sync can not end while this device does not save, and why', () => {
  const state = { status: 'firstSync', done: 0, total: 0, hasProblem: true } as const;
  const views = (['saveFailed', 'memoryOnly', 'refused'] as const).map((storageStatus) =>
    see(state, { storageStatus }),
  );
  views.forEach(({ title }) => expect(title).toBe('La primera sincronización no puede terminar'));
  expect(new Set(views.map(({ detail }) => detail)).size).toBe(3);
});

it('says «Sin conexión» only if there is surely no network', () => {
  const waiting = { status: 'waiting', reason: 'noConnection', retryAt: AT } as const;
  expect(see(waiting, { isOnline: false }).title).toBe('Sin conexión');
  expect(see(waiting)).toMatchObject({
    title: 'No pudimos conectarnos',
    detail: expect.stringMatching(/internet o nuestro servidor/),
  });
  const first = { status: 'firstSync', done: 0, total: 0, hasProblem: false } as const;
  for (const state of [synced(), first]) {
    expect(see(state, { isOnline: false }).title).toBe('Sin conexión');
  }
  // Another reason to wait is still the reason.
  const busy = { ...waiting, reason: 'dailyChanges' } as const;
  expect(see(busy, { isOnline: false }).title).toContain('límite');
});

it('says the day of the next try only if it is another one', () => {
  const next = (now: number) =>
    see({ status: 'waiting', reason: 'dailyChanges', retryAt: AT }, { now }).extra;
  expect(next(AT - 3_600_000)).toMatch(/^Próximo intento: 6:05/);
  expect(next(AT - 20 * 3_600_000)).toMatch(/^Próximo intento: domingo.*6:05/);
});

it('does not let a device join while it can not keep what it gets', () => {
  expect(whyCannotStart('ok', true)).toBeUndefined();
  expect(whyCannotStart('saveFailed', true)).toBeUndefined();
  expect(whyCannotStart('memoryOnly', true)).toContain('Cierra la app');
  expect(whyCannotStart('refused', true)).toBe(
    'Para sincronizar, este navegador debe permitir que la app guarde datos.',
  );
  expect(whyCannotStart('refused', false)).not.toContain('navegador');
});

it('blames the browser only on web', () => {
  expect(textOfSyncError('storage', true)).toMatch(/navegador.*bloquea.*espacio/);
  expect(textOfSyncError('storage', false)).not.toMatch(/navegador|bloque/);
  const stopped = { status: 'stopped', reason: 'tooManyConnections' } as const;
  expect(see(stopped).detail).toContain('pestañas');
  expect(see(stopped, { isWeb: false }).detail).not.toContain('pestañas');
});

it('says why it waits and when it tries again, and lets the person try', () => {
  const reasons = Object.keys(WAIT_REASONS) as (WaitReason | 'notLoaded')[]; // Its keys are these.
  const views = reasons.map((reason) => see({ status: 'waiting', reason, retryAt: AT }));
  for (const view of views) {
    expect(view).toMatchObject({ look: 'warning', canRetry: true });
    expect(view.detail).toBeTruthy();
    expect(view.extra).toMatch(/^Próximo intento: 6:05/);
  }
  expect(new Set(views.map(({ title }) => title)).size).toBe(reasons.length);
  // While hidden, trying does nothing.
  expect(see({ status: 'waiting', reason: 'hidden', retryAt: undefined })).toMatchObject({
    look: 'paused',
    canRetry: false,
    extra: undefined,
  });
});

it('asks to reload the page only on web', () => {
  const state = { status: 'waiting', reason: 'notLoaded', retryAt: AT } as const;
  expect(see(state).detail).toContain('recarga la página');
  expect(see(state, { isWeb: false }).detail).not.toContain('página');
});

it('says why it stopped, and lets the person try unless the device was removed', () => {
  const reasons = Object.keys(STOP_REASONS) as StopReason[]; // Its keys are these.
  const views = reasons.map((reason) => ({ reason, ...see({ status: 'stopped', reason }) }));
  for (const { reason, look, canRetry, detail } of views) {
    expect(look).toBe('warning');
    expect(detail).toBeTruthy();
    expect(canRetry).toBe(reason !== 'revoked' && reason !== 'spaceDeleted');
  }
  expect(new Set(views.map(({ title }) => title)).size).toBe(reasons.length);
});

it('says how to go back when a move stops for good', () => {
  for (const reason of ['spaceDeleted', 'revoked', 'spaceFull'] as const) {
    const [usual, moving] = [false, true].map((isMoving) =>
      see({ status: 'stopped', reason }, { isMoving }),
    );
    expect(moving).toMatchObject({ title: usual.title, detail: es.sync.moving.stopped });
    expect(usual.detail).not.toBe(es.sync.moving.stopped);
  }
  const other = { status: 'stopped', reason: 'tooManyConnections' } as const;
  expect(see(other, { isMoving: true })).toEqual(see(other));
});

it('says that the recipes are still here when the cloud copy is gone', () => {
  for (const reason of ['spaceDeleted', 'revoked'] as const) {
    const { detail } = see({ status: 'stopped', reason });
    expect(detail).toMatch(/siguen aquí|no se borraron/);
    expect(detail).toMatch(/eliminó la copia de la nube|copia de la nube ya se eliminó/);
  }
});

it('never says that the data was deleted, or not, when nobody knows', () => {
  const { errors } = es.sync.deleteDialog;
  expect(textOfDeletionError('notAsked', true)).toBe(errors.notAsked);
  expect(textOfDeletionError('offline', true)).toBe(errors.unknown);
  expect(textOfDeletionError('unavailable', true)).toBe(errors.notFinished);
  expect(textOfDeletionError('revoked', true)).toBe(errors.revoked);
  expect(textOfDeletionError('first_sync', true)).toBe(es.sync.deleteDialog.firstSync);
  expect(textOfDeletionError('busy', true)).toBe(es.sync.errors.busy);
});

it('names the recipe with the text that is too long, and says what to do', () => {
  for (const reason of ['spaceFull', 'partTooLarge'] as const) {
    const state = { status: 'stopped', reason } as const;
    const recipe = see(state, { tooLarge: { kind: 'recipe', id: 'a', title: 'Sopa' } });
    expect(recipe.title).toBe('«Sopa» tiene un texto demasiado largo');
    expect(recipe).toMatchObject({ canRetry: true, detail: expect.stringMatching(/Acórtalo/) });
    const deleted = { kind: 'recipe', id: 'a', title: 'Sopa', isDeleted: true } as const;
    expect(see(state, { tooLarge: deleted }).detail).toContain('Eliminadas recientemente');
    expect(see(state, { tooLarge: { kind: 'other' } }).detail).toContain('Siempre tengo');
    expect(see(state).title).not.toContain('Sopa');
  }
  const full = see({ status: 'stopped', reason: 'spaceFull' });
  expect(full.title).toBe('Tu espacio en la nube está lleno');
  // The steps, in order, with the names that the buttons have.
  const { disconnect, create, join } = es.sync;
  const steps = [disconnect, create, join].map((name) => full.detail?.indexOf(`«${name}»`) ?? -1);
  expect(steps).not.toContain(-1);
  expect(steps).toEqual([...steps].sort((a, b) => a - b));
  expect(full.detail).toContain('Sus recetas y fotos se conservan.');
});

describe('recipes with changes that were lost', () => {
  const lost = (id: string, title = id) => ({ id, title });

  it('are kept once each', () => {
    expect(addLostRecipes([lost('a'), lost('b')], [lost('b'), lost('c')])).toEqual([
      lost('a'),
      lost('b'),
      lost('c'),
    ]);
  });

  it('are named, but not so many that they cover the screen', () => {
    expect(lostRecipesText([])).toBeUndefined();
    expect(lostRecipesText([lost('a', 'Sopa')])?.title).toBe(
      '«Sopa» se eliminó en otro dispositivo',
    );
    expect(lostRecipesText([lost('a', '')])?.title).toMatch(/^Una receta se/);
    const five = ['A', 'B', 'C', 'D', 'E'].map((title) => lost(title));
    expect(lostRecipesText(five)?.title).toMatch(/^Se eliminaron 5 recetas/);
    expect(lostRecipesText(five)?.message).toMatch(/: «A», «B», «C», 2 más\.$/);
  });

  it('say which ones can still be recovered, and nothing of one that is back', () => {
    const [soup, flan, mole] = [lost('a', 'Sopa'), lost('b', 'Flan'), lost('c', 'Mole')];
    const deleted = [{ id: 'a', title: 'Otro', photoUri: '', deletedAt: 1 }];
    const now = (...recipes: ReturnType<typeof lost>[]) =>
      lostRecipesText(lostRecipesNow(recipes, { c: {} }, deleted));
    expect(now(mole)).toBeUndefined();
    expect(now(soup, mole)).toMatchObject({
      title: '«Sopa» se eliminó en otro dispositivo',
      message: expect.stringContaining('Puedes recuperarla'),
    });
    expect(now(flan, mole)?.message).toBe('También se eliminó aquí, con los cambios que tenía.');
    // Only the names of those that are gone.
    expect(now(soup, flan, mole)?.title).toMatch(/^Se eliminaron 2 recetas/);
    expect(now(soup, flan)?.message).toMatch(/^Puedes recuperar algunas.*: «Flan»\.$/);
    const both = [soup, flan].map((recipe) => ({ ...recipe, isRecoverable: true }));
    expect(lostRecipesText(both)?.message).toMatch(/Puedes recuperarlas.*: «Sopa», «Flan»\.$/);
  });

  it('are only so many, with short titles, so that the device keeps little', () => {
    const many = Array.from({ length: 900 }, (_, index) => lost(`${index}`, 'é'.repeat(5_000)));
    const kept = addLostRecipes([], many);
    expect(JSON.stringify(kept).length).toBeLessThan(10_000);
    expect(addLostRecipes(kept, many)).toEqual(kept);
    expect(parseLostRecipes(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(lostRecipesText(kept)?.title).toMatch(/^Se eliminaron más de 50 recetas/);
    expect(lostRecipesText(kept)?.message).toMatch(/…», entre otras\.$/);
    expect(lostRecipesText(kept.slice(0, 50))?.title).toMatch(/^Se eliminaron 50 recetas/);
  });

  it('are read from the device only if they make sense', () => {
    expect(parseLostRecipes({ id: 'a' })).toEqual([]);
    expect(parseLostRecipes([null, 'x', { id: 1, title: 'x' }, { id: 'a' }, lost('b')])).toEqual([
      lost('b'),
    ]);
  });

  it('may be old ones, so nothing says that the changes are recent', () => {
    const texts = [[lost('a')], [lost('a'), lost('b')]].map(lostRecipesText);
    expect(JSON.stringify(texts)).not.toContain('reciente');
  });

  it.each([
    ['a word', 'a'.repeat(39) + 'bcd', 'a'.repeat(39) + 'b'],
    ['a space', 'a'.repeat(39) + ' bcd', 'a'.repeat(39)],
    ['an accent of its own', 'a'.repeat(39) + 'e\u0301xx', 'a'.repeat(39)],
    ['a family', 'a'.repeat(38) + '👩‍👧‍👦xx', 'a'.repeat(38)],
    ['a skin tone', 'a'.repeat(39) + '👍🏽xx', 'a'.repeat(39)],
    ['a flag', 'a'.repeat(39) + '🇲🇽xx', 'a'.repeat(39)],
    ['the second of two flags', 'a'.repeat(38) + '🇲🇽🇵🇪xx', 'a'.repeat(38) + '🇲🇽'],
  ])('have a long title cut without breaking %s', (_what, title, kept) => {
    expect(lostRecipesText([lost('a', title)])?.title).toMatch(`«${kept}…» se eliminó`);
  });

  it('keep a title of just the limit', () => {
    const title = 'é'.repeat(40);
    expect(lostRecipesText([lost('a', title)])?.title).toMatch(`«${title}»`);
  });
});

it('says what is lost with this device, and never speaks of a code that it does not have', () => {
  const off: AppSyncState = { status: 'off' };
  const revoked: AppSyncState = { status: 'stopped', reason: 'revoked' };
  const place = (code?: string): MembershipState => ({
    status: 'member',
    id: 'one',
    code,
    codeMayBeOld: false,
    codeIsOld: false,
    access: createSyncAccess('one', () => Promise.reject(new Error('Not asked')), {
      isDone: () => true,
      setDone: () => undefined,
    }),
  });
  const { deviceStorage } = es;
  for (const [isWeb, where] of [[true, 'browser'] as const, [false, 'phone'] as const]) {
    const synced = deviceStorage.synced[where];
    expect(textOfStorage({ status: 'none' }, off, isWeb)).toEqual(deviceStorage[where]);
    expect(textOfStorage(place('A'), revoked, isWeb)).toEqual(deviceStorage[where]);
    expect(textOfStorage(place('A'), off, isWeb).loss).toBe(synced.loss);
    expect(textOfStorage(place(), off, isWeb).loss).toBe(synced.lossWithoutCode);
    expect(synced.lossWithoutCode).not.toContain('tu código');
  }
});
