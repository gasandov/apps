import type { SyncClient } from '../client';
import { createMembershipStore, MEMBERSHIP_KEY, type MembershipStore } from '../membership';

/** The same orders each time. To look at one that fails, run only its seed. */
const SEEDS = Array.from({ length: 400 }, (_, index) => index + 1);
const STEPS = 25;
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** Random numbers from 0 to 1 that depend only on the seed (mulberry32). */
function createRandom(seed: number) {
  let last = seed;
  return () => {
    last = (last + 0x6d2b79f5) | 0;
    let mixed = Math.imul(last ^ (last >>> 15), 1 | last);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** One device with up to three tabs, and its space on a server that is slow and loses answers. */
function createWorld(random: () => number, isOrderly: boolean) {
  const under = (limit: number) => Math.floor(random() * limit);
  const codes = { made: 0, current: '' };
  const newCode = () => (codes.current = String(++codes.made).padStart(28, 'A'));
  const device = { kept: '', before: '', canWrite: true, isCalm: false };
  const tellTabs = new Set<() => void>();
  let ids = 0;

  /** A request that the server gets, runs and answers when it wants, or refuses, or loses. */
  function replaceCode(): ReturnType<SyncClient['replaceCode']> {
    return new Promise((resolve) => {
      if (!device.isCalm && random() < 0.15) {
        setTimeout(() => resolve({ error: 'daily_limit' }), under(5 * SECOND));
        return;
      }
      const isSlow = !device.isCalm && random() < 0.4;
      const isLost = !device.isCalm && random() < 0.3;
      // It surely runs in less than a minute, although the app waits for only 30 seconds.
      const runsAfter = under(isSlow ? 59 * SECOND : 2 * SECOND);
      setTimeout(() => {
        const code = newCode();
        if (!isLost) {
          setTimeout(() => resolve({ code }), under(3 * SECOND));
        }
      }, runsAfter);
      const givesUpAfter = isLost && random() < 0.5 ? under(5 * SECOND) : 30 * SECOND;
      setTimeout(() => resolve({ error: 'offline' }), givesUpAfter);
    });
  }

  function getTicket(code?: string): ReturnType<SyncClient['getTicket']> {
    return new Promise((resolve, reject) => {
      setTimeout(
        () => {
          const codeIsCurrent = code === codes.current;
          const isLost = !device.isCalm && random() < 0.2;
          const answer = () =>
            isLost
              ? reject(new Error('Lost'))
              : resolve({ ticket: 't', serverTime: 1, codeIsCurrent });
          setTimeout(answer, under(5 * SECOND));
        },
        under(5 * SECOND),
      );
    });
  }

  /** Opens a tab that is connected, so it settles its doubts as the app does. */
  function openTab() {
    let isOpen = true;
    /** Once a tab is closed, no answer gets to it. */
    const whileOpen = <Answer>(answer: Promise<Answer>) =>
      new Promise<Answer>((resolve, reject) => {
        answer.then(
          (value) => isOpen && resolve(value),
          (error: unknown) => isOpen && reject(error),
        );
      });
    const read = () => {
      // The other tab wrote at the same instant, and this one doesn't see it yet.
      const isLate = !isOrderly && !device.isCalm && random() < 0.05;
      return isLate ? device.before : device.kept;
    };
    const membership = createMembershipStore({
      client: {
        createSpace: async () => ({ code: newCode(), token: 'token' }),
        joinSpace: async () => ({ error: 'offline' }),
        replaceCode: () => whileOpen(replaceCode()),
        disconnect: async () => ({ done: true }),
        deleteSpace: async () => ({ done: true }),
        getTicket: (_token, _until, code) => whileOpen(getTicket(code)),
      },
      storage: {
        getItem: () => read() || null,
        setItem(key, text) {
          if (!device.canWrite) {
            throw new Error('Full');
          }
          if (key === MEMBERSHIP_KEY) {
            device.before = device.kept === '' ? text : device.kept;
            device.kept = text;
            tellTabs.forEach((tell) => tell !== tellOwn && tell());
          }
        },
        removeItem: async () => undefined,
        watch: () => () => undefined,
      },
      marks: { getItem: () => null, setItem: () => undefined },
      newId: () => `id-${++ids}`,
    });
    const tellOwn = () => membership.refresh();
    tellTabs.add(tellOwn);
    let stopSettling = () => {};
    const settle = () => {
      stopSettling();
      const state = membership.getState();
      stopSettling =
        state.status === 'member' && state.codeMayBeOld ? membership.settleDoubt() : () => {};
    };
    const stopWatching = membership.watch(settle);
    settle();
    return {
      membership,
      /** What each connection does first. */
      connect: () => ticketOf(membership).catch(() => undefined),
      close() {
        isOpen = false;
        tellTabs.delete(tellOwn);
        stopWatching();
        stopSettling();
      },
    };
  }
  return { codes, device, openTab, under };
}

const signal = new AbortController().signal;
async function ticketOf(membership: MembershipStore) {
  const state = membership.getState();
  return state.status === 'member' ? state.access.getTicket(signal) : undefined;
}

function memberOf(membership: MembershipStore) {
  membership.refresh();
  const state = membership.getState();
  if (state.status !== 'member') {
    throw new Error(`The membership was lost: ${state.status}`);
  }
  return { code: state.code.replaceAll('-', ''), codeMayBeOld: state.codeMayBeOld };
}

const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/**
 * In half of the orders nobody sets the clock and each tab sees at once what another one writes.
 * There, a code that is kept as good works at every moment, not only after the last check.
 */
async function runOrder(seed: number) {
  const isOrderly = seed % 2 === 0;
  const { codes, device, openTab, under } = createWorld(createRandom(seed), isOrderly);
  const first = openTab();
  await first.membership.createSpace();
  const tabs = [first, ...Array.from({ length: 1 + under(2) }, openTab)];

  for (let step = 0; step < STEPS; step++) {
    const place = under(tabs.length);
    const tab = tabs[place];
    switch (under(6)) {
      case 0:
      case 1:
        void tab.membership.replaceCode();
        break;
      case 2:
        void tab.connect();
        break;
      case 3: // Reloads the page, maybe in the middle of something.
        tab.close();
        tabs[place] = openTab();
        break;
      case 4:
        device.canWrite = !device.canWrite;
        break;
      case 5: // Someone sets the clock.
        if (!isOrderly)
          jest.setSystemTime(Date.now() + (under(2) === 0 ? -1 : 1) * under(10 * MINUTE));
        break;
    }
    for (let seconds = under(20); seconds >= 0; seconds--) {
      const { code, codeMayBeOld } = memberOf(tabs[under(tabs.length)].membership);
      if (isOrderly && !codeMayBeOld) {
        expect({ seed, step, code }).toEqual({ seed, step, code: codes.current });
      }
      await wait(SECOND);
    }
  }

  // From now on all goes well, and what was still running at the server ends.
  Object.assign(device, { canWrite: true, isCalm: true });
  await wait(2 * MINUTE);
  const connecting = tabs.map((tab) => tab.connect());
  await wait(20 * MINUTE);
  await Promise.all(connecting);

  for (const { membership } of tabs) {
    const { code, codeMayBeOld } = memberOf(membership);
    // In doubt only if it is old for sure, and good only if it works.
    expect({ seed, codeMayBeOld }).toEqual({ seed, codeMayBeOld: code !== codes.current });
  }
  const [{ membership }] = tabs;
  if (memberOf(membership).codeMayBeOld) {
    const asking = membership.replaceCode();
    await wait(MINUTE);
    expect(await asking).toHaveProperty('code');
  }
  expect({ seed, ...memberOf(membership) }).toEqual({
    seed,
    code: codes.current,
    codeMayBeOld: false,
  });
  tabs.forEach((tab) => tab.close());
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('ends with a code that works, or known to be old, after any order of things', async () => {
  for (const seed of SEEDS) {
    await runOrder(seed);
    jest.clearAllTimers();
  }
});
