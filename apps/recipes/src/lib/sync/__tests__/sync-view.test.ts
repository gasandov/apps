import type { StorageStatus } from '@/store/device-storage';
import type { SyncState } from '@/sync/connection';
import type { StopReason, WaitReason } from '@/sync/policy';
import type { AppSyncState } from '@/sync/sync-switch';

import { addLostRecipes, lostRecipesText } from '../lost-recipes-text';
import { viewOfSync } from '../sync-view';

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
  }: Partial<Parameters<typeof viewOfSync>[1]> = {},
) => viewOfSync(state, { storageStatus, isOnline, isWeb });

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
    expect(canRetry).toBe(reason !== 'revoked');
  }
  expect(new Set(views.map(({ title }) => title)).size).toBe(reasons.length);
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
});
