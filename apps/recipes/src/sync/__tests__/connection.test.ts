import { SYNC_PING } from '@apps/shared';

import type { AppStore } from '@/store/create-store';
import { addRecipe, deleteRecipe, listRecipeIds, updateRecipe } from '@/store/recipes';
import { addSampleRecipes } from '@/store/sample-recipes';
import { pastaInput, SAMPLE_IDS } from '@/store/__tests__/helpers';

import { HIDDEN_LIMIT_MS, type SyncState } from '../connection';
import { ATTEMPTS_KEY, DAILY_ATTEMPTS } from '../daily-attempts';
import {
  createFakeApp,
  createFakeRoom,
  DELAY_MS,
  type FakeApp,
  type FakeRoom,
  SECRET,
} from './fake-room';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const fillWith = (recipes: number) => (store: AppStore) => {
  for (let index = 0; index < recipes; index++) {
    addRecipe(store, pastaInput({ title: `Receta ${index}` }));
  }
};
const inRoom = () => room.store.getRowIds('recipes').length;
const isPart = (text: string) => text.length > 5_000;

let room: FakeRoom;
let apps: FakeApp[];
let logged: jest.SpyInstance[];

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 25, 10) });
  room = createFakeRoom();
  apps = [];
  logged = (['log', 'warn', 'error', 'info', 'debug'] as const).map((level) =>
    jest.spyOn(console, level).mockImplementation(() => undefined),
  );
});

afterEach(async () => {
  apps.forEach(({ connection }) => connection.stop());
  await pass(MINUTE);
  // Whatever the test did, the ticket is nowhere to be seen.
  const seen = [
    ...logged.flatMap(({ mock }) => mock.calls.flat().map(String)),
    ...apps.map(({ states, kept, store }) =>
      JSON.stringify([states, [...kept], store.getContent()]),
    ),
  ];
  expect(seen.filter((text) => text.includes(SECRET))).toEqual([]);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function open(options?: Parameters<typeof createFakeApp>[1]): FakeApp {
  const app = createFakeApp(room, options);
  apps.push(app);
  return app;
}

async function synced(options?: Parameters<typeof createFakeApp>[1]): Promise<FakeApp> {
  const app = open(options);
  await pass(5 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  return app;
}

const SYNCED: SyncState = {
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
};
const statuses = ({ states }: FakeApp) => [...new Set(states.map(({ status }) => status))];

describe('a connection', () => {
  it('keeps two devices equal, with the real client of TinyBase', async () => {
    const one = await synced({ fill: fillWith(3) });
    const two = await synced();
    expect(statuses(one)).toEqual(['connecting', 'synced']);
    expect(two.store.getTables()).toEqual(one.store.getTables());
    const [first = '', second = ''] = listRecipeIds(one.store);
    updateRecipe(two.store, first, pastaInput({ title: 'Otra' }));
    deleteRecipe(one.store, second);
    await pass(5 * SECOND);
    expect(one.store.getCell('recipes', first, 'title')).toBe('Otra');
    expect(two.store.getTables()).toEqual(one.store.getTables());
    expect(two.store.getRowIds('recipes')).toHaveLength(2);
  });

  it('downloads nothing again when the app opens with everything', async () => {
    const app = await synced({ fill: fillWith(20) });
    app.reopen();
    await pass(5 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
    const { sent, received } = app.socket();
    expect([...sent, ...received].filter(isPart)).toEqual([]);
  });

  it('shows the first sync, which brings back a deleted sample, and notes it', async () => {
    await synced({ fill: addSampleRecipes });
    const app = open({
      joined: false,
      fill(store) {
        addSampleRecipes(store);
        deleteRecipe(store, SAMPLE_IDS[0]);
        fillWith(2)(store);
      },
    });
    await pass(5 * SECOND);
    expect(statuses(app)).toEqual(['connecting', 'firstSync', 'synced']);
    expect(app.states).toContainEqual({
      status: 'firstSync',
      done: 0,
      total: 0,
      hasProblem: false,
    });
    expect(app.joined).toBe(true);
    expect(app.store.hasRow('recipes', SAMPLE_IDS[0])).toBe(true);
    expect(inRoom()).toBe(5);
  });

  it('says it when nothing can be saved on the device', async () => {
    const app = open({ joined: false });
    app.canSave = false;
    await pass(5 * SECOND);
    expect(app.connection.getState()).toMatchObject({ status: 'firstSync', hasProblem: true });
    expect(app.joined).toBe(false);
  });

  it('says that changes from the future wait', async () => {
    const app = await synced();
    const now = Date.now();
    jest.setSystemTime(now + 30 * MINUTE);
    addRecipe(app.store, pastaInput());
    jest.setSystemTime(now);
    await pass(3 * SECOND);
    const state = app.connection.getState();
    expect(state).toMatchObject({ status: 'synced', isWorking: false });
    expect('heldUntil' in state && state.heldUntil).toBeGreaterThan(now + 20 * MINUTE);
    expect(inRoom()).toBe(0);
  });

  it('names a recipe whose edit is lost, once', async () => {
    const one = await synced({ fill: fillWith(1) });
    const two = await synced();
    const [id = ''] = listRecipeIds(one.store);
    one.hide();
    await pass(2 * MINUTE);
    deleteRecipe(one.store, id);
    await pass(SECOND);
    updateRecipe(two.store, id, pastaInput({ title: 'Editada' }));
    await pass(5 * SECOND);
    one.show();
    await pass(5 * SECOND);
    two.reopen();
    await pass(5 * SECOND);
    expect(two.lost).toEqual([{ id, title: 'Editada' }]);
    expect(one.lost).toEqual([]);
    expect(two.store.hasRow('recipes', id)).toBe(false);
  });

  it('does not start with a mock recipe', async () => {
    const app = open({ fill: (store) => store.setRow('recipes', 'mock-1', { title: 'x' }) });
    await pass(HOUR);
    expect(app.connection.getState()).toEqual({ status: 'stopped', reason: 'mockRecipes' });
    expect(app.tickets).toBe(0);
  });

  it('goes on although showing the state fails', async () => {
    const app = open();
    app.connection.watch(() => {
      throw new Error('Screen');
    });
    await pass(5 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
  });
});

describe('after the room closes', () => {
  it.each([
    [4001, 'revoked'],
    [4003, 'spaceFull'],
    [4004, 'tooManyConnections'],
  ])('with %i it stops, and only some come back on their own', async (code, reason) => {
    const app = await synced();
    app.socket().drop(code);
    expect(app.connection.getState()).toEqual({ status: 'stopped', reason });
    await pass(24 * HOUR);
    app.goOnline();
    app.hide();
    await pass(30 * SECOND);
    app.show();
    await pass(5 * SECOND);
    expect(app.tickets).toBe(1);
    // Coming back after a while is like opening the app.
    app.hide();
    await pass(2 * MINUTE);
    app.show();
    await pass(5 * SECOND);
    expect(app.tickets).toBe(reason === 'revoked' ? 1 : 2);
    app.connection.retry();
    await pass(5 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it.each([
    [1006, 'noConnection'],
    [4005, 'serverBusy'],
    [4002, 'dailyChanges'],
    [4007, 'adjusting'],
    [1007, 'adjusting'],
  ])('with %i it waits 5 s and connects again', async (code, reason) => {
    const app = await synced();
    app.socket().drop(code);
    expect(app.connection.getState()).toEqual({
      status: 'waiting',
      reason,
      retryAt: Date.now() + 5 * SECOND,
    });
    addRecipe(app.store, pastaInput());
    await pass(4 * SECOND);
    expect(app.tickets).toBe(1);
    await pass(6 * SECOND);
    expect(app.tickets).toBe(2);
    expect(app.connection.getState()).toEqual(SYNCED);
    expect(inRoom()).toBe(1);
  });

  it('with 4002 always, it waits for the next day after two more tries', async () => {
    const app = open({ fill: fillWith(1) });
    room.refuse = () => 4002;
    await pass(2 * MINUTE);
    expect(app.tickets).toBe(3);
    expect(app.connection.getState()).toEqual({
      status: 'waiting',
      reason: 'dailyChanges',
      retryAt: expect.any(Number),
    });
    app.hide();
    await pass(HOUR);
    app.show();
    await pass(12 * HOUR);
    expect(app.tickets).toBe(3);
    room.refuse = () => undefined;
    await pass(2 * HOUR);
    expect(app.tickets).toBe(4);
    expect(inRoom()).toBe(1);
  });

  it('with 4006, it sends in parts what a long time offline left', async () => {
    const app = open({ fill: fillWith(60) });
    const sizes: number[] = [];
    // Too small for the whole, and also for a part of the usual size.
    room.refuse = (text) => {
      sizes.push(text.length);
      return text.length > 30_000 ? 4006 : undefined;
    };
    await pass(2 * MINUTE);
    expect(app.connection.getState()).toEqual({ status: 'stopped', reason: 'partTooLarge' });
    expect(app.tickets).toBe(3);
    room.refuse = (text) => (text.length > 850_000 ? 4006 : undefined);
    app.connection.retry();
    await pass(MINUTE);
    expect(inRoom()).toBe(60);
  });

  it('with 4006 once, the next relay starts empty, downloads, and uploads the rest', async () => {
    await synced({ fill: fillWith(5) });
    const app = open({ fill: fillWith(30) });
    let refused = 0;
    room.refuse = (text) => (text.length > 20_000 && ++refused === 1 ? 4006 : undefined);
    await pass(30 * SECOND);
    expect(app.tickets).toBe(2);
    // It said that it had nothing.
    expect(app.socket().sent.some((text) => text.endsWith(',[0,0]]'))).toBe(true);
    expect(inRoom()).toBe(35);
    expect(app.store.getRowIds('recipes')).toHaveLength(35);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it('with 4005 for being slow, it sends smaller parts until they fit', async () => {
    const app = open({ joined: false, fill: fillWith(300) });
    const refused: number[] = [];
    room.refuse = (text) => {
      if (text.length < 150_000) {
        return undefined;
      }
      refused.push(text.length);
      return 4005;
    };
    await pass(20 * MINUTE);
    expect(app.connection.getState()).toEqual(SYNCED);
    expect(inRoom()).toBe(300);
    // Twice of the usual size, or all there is, then half of it, and so on.
    expect(app.tickets).toBe(refused.length + 1);
    expect(refused).toHaveLength(4);
    expect(refused[2]).toBeLessThan(420_000);
    expect(refused[3]).toBeLessThan(220_000);
  });

  it('with 4007 twice, it stops', async () => {
    const app = await synced();
    app.socket().drop(4007);
    await pass(10 * SECOND);
    app.socket().drop(4007);
    expect(app.connection.getState()).toEqual({ status: 'stopped', reason: 'invalid' });
  });

  it('forgets old failures only once a connection has lasted', async () => {
    const app = await synced();
    const waits: number[] = [];
    const drop = () => {
      app.socket().drop(1006);
      const state = app.connection.getState();
      waits.push(('retryAt' in state ? (state.retryAt ?? 0) : 0) - Date.now());
    };
    drop();
    await pass(10 * SECOND);
    drop();
    await pass(20 * MINUTE);
    drop();
    await pass(40 * MINUTE);
    drop();
    expect(waits).toEqual([5 * SECOND, 30 * SECOND, 2 * MINUTE, 5 * SECOND]);
  });
});

describe('a message that nobody can read', () => {
  it.each(['nonsense', 'S\n["x",99,[]]', 'S\n{'])('closes it (%s)', async (text) => {
    const app = await synced();
    const socket = app.socket();
    socket.deliver(text);
    await pass(DELAY_MS);
    // Not with 1007, which browsers refuse and leaves it open.
    expect(socket.closedWith).toBe(3000);
    expect(app.connection.getState()).toMatchObject({ status: 'waiting', reason: 'adjusting' });
    await pass(10 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
  });
});

describe('without a ticket', () => {
  it.each([
    ['revoked', { status: 'stopped', reason: 'revoked' }],
    ['daily_limit', { status: 'waiting', reason: 'dailyConnections' }],
  ] as const)('because of "%s"', async (error, state) => {
    const app = open();
    app.answer = async () => ({ error });
    await pass(12 * HOUR);
    expect(app.connection.getState()).toMatchObject(state);
    expect(app.tickets).toBe(1);
    expect(room.sockets).toEqual([]);
  });

  it('because there is no network, it tries less and less, and at once when it returns', async () => {
    const app = open();
    app.answer = async () => {
      throw new Error(`No network, ${SECRET}`);
    };
    const tries: number[] = [];
    for (const ms of [4 * SECOND, 2 * SECOND, 30 * SECOND, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE]) {
      await pass(ms);
      tries.push(app.tickets);
    }
    expect(tries).toEqual([1, 2, 3, 4, 5, 6]);
    expect(app.connection.getState()).toMatchObject({ status: 'waiting', reason: 'noConnection' });
    app.answer = async () => ({ ticket: SECRET, serverTime: Date.now() });
    app.goOnline();
    await pass(5 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it('nor asks for one when the browser says that there is no network', async () => {
    const app = open();
    app.isOnline = false;
    app.reopen();
    await pass(12 * HOUR);
    expect(app.tickets).toBe(0);
    app.goOnline();
    await pass(5 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it('because it never comes, or comes too late', async () => {
    const app = open();
    let aborted = false;
    let answerLate = () => {};
    app.answer = (signal) => {
      signal.addEventListener('abort', () => (aborted = true));
      return new Promise((resolve) => {
        answerLate = () => resolve({ ticket: SECRET, serverTime: Date.now() });
      });
    };
    await pass(20 * SECOND);
    expect(aborted).toBe(true);
    expect(app.connection.getState()).toMatchObject({ status: 'waiting', reason: 'noConnection' });
    answerLate();
    await pass(SECOND);
    expect(room.sockets).toEqual([]);
  });
});

describe('the clock', () => {
  it.each([-10, -4.5, 4.5, 10])(
    '%s minutes off does not connect, and is tried on return',
    async (off) => {
      const real = Date.now();
      const app = open();
      app.connection.stop();
      jest.setSystemTime(real + off * MINUTE);
      app.reopen();
      await pass(SECOND);
      expect(app.connection.getState()).toMatchObject({ status: 'waiting', reason: 'wrongClock' });
      expect(room.sockets).toEqual([]);
      app.hide();
      jest.setSystemTime(Date.now() - off * MINUTE);
      app.show();
      await pass(4 * SECOND);
      expect(app.connection.getState()).toEqual(SYNCED);
    },
  );

  it('is not wrong because an answer takes long', async () => {
    const app = open();
    app.connection.stop();
    jest.setSystemTime(Date.now() + 3.9 * MINUTE);
    const { answer } = app;
    app.answer = async (signal) => {
      const reply = await answer(signal);
      await pause(15 * SECOND);
      return reply;
    };
    app.reopen();
    await pass(30 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it('that jumps while connected asks for the time again', async () => {
    const app = await synced();
    jest.setSystemTime(Date.now() + 24 * HOUR);
    await pass(SYNC_PING.everyMs + 10 * SECOND);
    expect(app.tickets).toBe(2);
    expect(app.connection.getState()).toMatchObject({ status: 'waiting', reason: 'wrongClock' });
  });

  it('that goes back does not make a wait longer', async () => {
    const app = await synced();
    app.socket().drop(1006);
    jest.setSystemTime(Date.now() - 24 * HOUR);
    app.hide();
    app.show();
    await pass(6 * SECOND);
    expect(app.tickets).toBe(2);
  });
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('pings', () => {
  const pings = (app: FakeApp) =>
    app.socket().sent.filter((text) => text === SYNC_PING.request).length;

  it('go every 30 s while the app is in view, and change nothing', async () => {
    const app = await synced({ fill: fillWith(1) });
    const { length } = app.states;
    await pass(5 * MINUTE);
    expect(pings(app)).toBe(10);
    expect(app.states).toHaveLength(length);
    app.hide();
    await pass(50 * SECOND);
    expect(pings(app)).toBe(10);
    app.show();
    expect(pings(app)).toBe(11);
  });

  it('without an answer close it, although no close event comes', async () => {
    const app = await synced();
    const socket = app.socket();
    socket.isDead = true;
    await pass(85 * SECOND);
    expect(app.tickets).toBe(1);
    await pass(15 * SECOND);
    expect(socket.closedWith).toBe(3000);
    expect(app.tickets).toBe(2);
    expect(app.connection.getState()).toEqual(SYNCED);
  });
});

describe('when the app is hidden', () => {
  it('for a moment, nothing happens', async () => {
    const app = await synced();
    app.hide();
    await pass(HIDDEN_LIMIT_MS - 1);
    app.show();
    await pass(5 * MINUTE);
    expect(app.tickets).toBe(1);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it('for longer, it disconnects, and connects at once on return', async () => {
    const app = await synced();
    app.hide();
    await pass(HIDDEN_LIMIT_MS);
    expect(app.socket().closedWith).toBe(3000);
    expect(app.connection.getState()).toEqual({
      status: 'waiting',
      reason: 'hidden',
      retryAt: undefined,
    });
    addRecipe(app.store, pastaInput());
    await pass(HOUR);
    expect(app.tickets).toBe(1);
    app.show();
    await pass(3 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
    expect(inRoom()).toBe(1);
  });

  it('with its timers stopped, as on phones, it also starts again', async () => {
    const app = await synced();
    const old = app.socket();
    app.hide();
    jest.setSystemTime(Date.now() + HOUR);
    app.show();
    expect(old.closedWith).toBe(3000);
    app.answer = async () => ({ ticket: SECRET, serverTime: Date.now() });
    await pass(3 * SECOND);
    expect(app.tickets).toBe(2);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it('from the start, it waits to be seen', async () => {
    const app = open({ isVisible: false });
    await pass(HOUR);
    expect(app.tickets).toBe(0);
    app.show();
    await pass(5 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it('while it waits to try again, it tries on return if it was due', async () => {
    const app = await synced();
    app.socket().drop(4005);
    app.hide();
    await pass(30 * SECOND);
    expect(app.tickets).toBe(1);
    app.show();
    await pass(0);
    expect(app.tickets).toBe(2);
  });
});

describe('the attempts of a day', () => {
  /** Until it waits for the next day. */
  async function useAll(app: FakeApp) {
    app.answer = async () => {
      throw new Error('No');
    };
    await pass(SECOND);
    for (let count = 0; count < 2 * DAILY_ATTEMPTS; count++) {
      app.reopen();
      await pass(SECOND);
    }
  }

  it('are limited also for an app that opens again and again', async () => {
    const app = open();
    await useAll(app);
    expect(app.tickets).toBe(DAILY_ATTEMPTS);
    expect(app.connection.getState()).toMatchObject({
      status: 'waiting',
      reason: 'dailyConnections',
    });
    // Another tab has the same count.
    const other = open({ kept: app.kept });
    await pass(HOUR);
    expect(other.tickets).toBe(0);
    // The person may always ask.
    app.connection.retry();
    await pass(SECOND);
    expect(app.tickets).toBe(DAILY_ATTEMPTS + 1);
  });

  it('start again after midnight UTC', async () => {
    const app = open();
    const { answer } = app;
    await useAll(app);
    app.answer = answer;
    await pass(13.9 * HOUR);
    expect(app.tickets).toBe(DAILY_ATTEMPTS);
    await pass(HOUR);
    expect(app.connection.getState()).toEqual(SYNCED);
    expect(app.kept.get(ATTEMPTS_KEY)).toMatch(/:1$/);
  });

  it('are counted before each one, in case the app crashes in it', () => {
    const app = open();
    expect(app.tickets).toBe(0);
    expect(app.kept.get(ATTEMPTS_KEY)).toMatch(/:1$/);
  });

  it('do not last forever if the clock was in the future, nor break with odd data', async () => {
    const kept = new Map([[ATTEMPTS_KEY, '99999999:60']]);
    await synced({ kept });
    await synced({ kept: new Map([[ATTEMPTS_KEY, 'x']]) });
  });

  it('are counted in memory if they can not be kept', async () => {
    const kept = new Map<string, string>();
    kept.set = () => {
      throw new Error('Full');
    };
    const app = open({ kept });
    app.answer = async () => {
      throw new Error('No');
    };
    for (let count = 0; count < 100; count++) {
      app.hide();
      await pass(MINUTE);
      app.show();
      await pass(SECOND);
    }
    expect(app.tickets).toBe(DAILY_ATTEMPTS);
  });
});

/** Moments of a first sync with something to download and to upload, and of what follows. */
const MOMENTS = Array.from({ length: 40 }, (_moment, index) => index * 50 + 5);

describe('at any moment of a first sync', () => {
  function join() {
    return open({
      joined: false,
      fill(store) {
        addSampleRecipes(store);
        deleteRecipe(store, SAMPLE_IDS[0]);
        fillWith(4)(store);
      },
    });
  }

  it.each(MOMENTS)('stop leaves nothing running (%i ms)', async (ms) => {
    await synced({ fill: addSampleRecipes });
    apps[0]?.connection.stop();
    await pass(MINUTE);
    const app = join();
    await pass(ms);
    const before = app.store.getMergeableContentHashes();
    app.connection.stop();
    const { length } = app.states;
    expect(app.connection.getState()).toEqual({ status: 'off' });
    app.hide();
    app.show();
    app.goOnline();
    app.connection.retry();
    await pass(MINUTE); // The fake room's own waits.
    expect(jest.getTimerCount()).toBe(0);
    expect(app.states).toHaveLength(length);
    expect(app.store.getMergeableContentHashes()).toEqual(before);
    expect(room.sockets.every(({ readyState }) => readyState >= 2)).toBe(true);
  });

  it('those moments go from the ticket until all is done', async () => {
    await synced({ fill: addSampleRecipes });
    const app = join();
    await pass(MOMENTS[0] ?? 0);
    expect(app.connection.getState()).toEqual({ status: 'connecting' });
    await pass((MOMENTS.at(-1) ?? 0) - (MOMENTS[0] ?? 0));
    expect(app.connection.getState()).toEqual(SYNCED);
  });

  it.each(MOMENTS)('it can lose the connection, or be hidden, and end well (%i ms)', async (ms) => {
    const old = await synced({ fill: addSampleRecipes });
    const app = join();
    await pass(ms);
    if (room.sockets.length > 1) {
      app.socket().drop(1006);
    }
    await pass(5 * SECOND + ms);
    app.hide();
    await pass(2 * MINUTE);
    app.show();
    await pass(20 * SECOND);
    expect(app.connection.getState()).toEqual(SYNCED);
    expect(app.store.getRowIds('recipes')).toHaveLength(7);
    expect(old.store.getTables()).toEqual(app.store.getTables());
    expect(room.store.getRowIds('recipes')).toHaveLength(7);
  });
});

it('can be stopped while hidden, or by whoever hears of a new state', async () => {
  const hidden = await synced();
  hidden.hide();
  hidden.connection.stop();
  await pass(50 * SECOND); // The fake socket closes, but the limit for being hidden is not over.
  expect(jest.getTimerCount()).toBe(0);
  for (const status of ['firstSync', 'synced', 'waiting', 'stopped', 'connecting']) {
    const app = open({ joined: false, fill: fillWith(1) });
    app.connection.watch(() => {
      if (app.connection.getState().status === status) {
        app.connection.stop();
      }
    });
    await pass(3 * SECOND);
    if (status !== 'firstSync' && status !== 'synced') {
      app.socket().drop(status === 'stopped' ? 4003 : 1006);
      await pass(6 * SECOND);
    }
    expect(app.connection.getState()).toEqual({ status: 'off' });
    expect(app.states.at(-1)).toEqual({ status: 'off' });
  }
  await pass(MINUTE);
  expect(jest.getTimerCount()).toBe(0);
});

it('does not hear an old socket that answers or closes late', async () => {
  const other = await synced({ fill: fillWith(1) });
  const app = await synced();
  const old = app.socket();
  const { send } = old;
  // It takes the question, and answers when nobody waits any more.
  old.send = () => undefined;
  addRecipe(app.store, pastaInput());
  await pass(1_500);
  app.hide();
  await pass(2 * MINUTE);
  app.show();
  await pass(5 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  const hashes = app.store.getMergeableContentHashes();
  old.send = send;
  old.emit('message', { data: 'S\nnonsense' });
  old.emit('open');
  old.emit('error', { target: { url: old.url } });
  old.emit('close', { code: 4001 });
  await pass(5 * MINUTE);
  expect(app.connection.getState()).toEqual(SYNCED);
  expect(app.tickets).toBe(2);
  expect(app.store.getMergeableContentHashes()).toEqual(hashes);
  expect(other.store.getTables()).toEqual(app.store.getTables());
});

it('does not say the address if the socket can not be made', async () => {
  const app = open();
  room.sockets.push = () => {
    throw new SyntaxError(`The URL 'wss://api?ticket=${SECRET}' is invalid`);
  };
  await pass(MINUTE);
  expect(app.connection.getState()).toEqual({ status: 'stopped', reason: 'invalid' });
  expect(console.error).toHaveBeenCalledWith('Sync could not connect', 'SyntaxError');
});

it('waits if the socket never opens', async () => {
  room.opens = false;
  const app = open();
  await pass(21 * SECOND);
  expect(app.socket().closedWith).toBe(3000);
  expect(app.connection.getState()).toMatchObject({ status: 'waiting', reason: 'noConnection' });
});
