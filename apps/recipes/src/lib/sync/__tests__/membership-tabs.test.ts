import { parseSyncCode } from '@apps/shared';

import type { SyncClient, SyncErrorKind } from '../client';
import { createMembershipStore, MEMBERSHIP_KEY, type MembershipStore } from '../membership';

/** The same orders each time. To look at one that fails, run only its seed. */
const SEEDS = Array.from({ length: 500 }, (_, index) => index + 1);
const PROOF = { grant: 'grant', verifier: 'verifier' };
const SECOND = 1_000;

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

type Habits = Readonly<{ withGoogle: boolean; losesAnswers: boolean; cancels: boolean }>;

/** One browser, and what the server knows of it: one place in each space, with its last token. */
function createWorld(random: () => number, { losesAnswers }: Habits) {
  const places = new Map<string, string>();
  const codes = new Map([['home', codeOf(1)]]);
  const server = {
    places,
    codes,
    account: random() < 0.5 ? 'home' : undefined,
    isCalm: false,
    /** A place was given back while no tab had one: another may have been on its way to a tab. */
    gaveBackUnseen: false,
  };
  const device: { kept: string | null } = { kept: null };
  let made = 1;
  const under = (limit: number) => random() * limit;
  const pause = () => new Promise((resolve) => setTimeout(resolve, under(3 * SECOND)));

  const refuse = (error: SyncErrorKind) => ({ error });
  async function ask<Answer>(run: () => Answer): Promise<Answer | Readonly<{ error: 'offline' }>> {
    await pause();
    const isLost = losesAnswers && !server.isCalm && random() < 0.2;
    if (isLost && random() < 0.5) {
      return { error: 'offline' };
    }
    const answer = run();
    await pause();
    return isLost ? { error: 'offline' } : answer;
  }
  function letIn(space: string) {
    places.forEach((of, token) => of === space && places.delete(token));
    const token = `token-${++made}`;
    places.set(token, space);
    return token;
  }
  function create() {
    const space = `space-${++made}`;
    codes.set(space, codeOf(made));
    return { space, code: codeOf(made), token: letIn(space) };
  }

  const client: SyncClient = {
    hasGoogle: async () => true,
    createSpace: () => ask(create),
    joinSpace: (code) =>
      ask(() =>
        codes.get('home') === code ? { code, token: letIn('home') } : refuse('code_not_found'),
      ),
    enterWithGoogle: () =>
      ask(() =>
        server.account === undefined
          ? refuse('account_without_space')
          : { token: letIn(server.account) },
      ),
    createWithGoogle: () =>
      ask(() => {
        if (server.account !== undefined) return refuse('account_has_space');
        const { space, ...entry } = create();
        server.account = space;
        return entry;
      }),
    replaceCode: (token) =>
      ask(() => {
        const space = places.get(token);
        if (space === undefined) return refuse('revoked');
        codes.set(space, codeOf(++made));
        return { code: codeOf(made) };
      }),
    disconnect(token) {
      server.gaveBackUnseen ||= device.kept === null;
      return ask(() => (places.delete(token) ? { done: true } : refuse('revoked')));
    },
    linkGoogle: async () => ({ error: 'offline' }),
    unlinkGoogle: async () => ({ error: 'offline' }),
    deleteSpace: async () => ({ error: 'offline' }),
    async getTicket(token, _signal, code) {
      const answer = await ask(() => places.get(token));
      if (typeof answer === 'object') throw new Error('Lost');
      return answer === undefined
        ? { error: 'revoked' }
        : { ticket: 't', serverTime: 1, codeIsCurrent: codes.get(answer) === code };
    },
  };

  const tabs: MembershipStore[] = [];
  function openTab() {
    const membership = createMembershipStore({
      client,
      storage: {
        getItem: (key) => (key === MEMBERSHIP_KEY ? device.kept : null),
        setItem(key, text) {
          if (key === MEMBERSHIP_KEY) {
            device.kept = text;
            tabs.forEach((tab) => tab !== membership && tab.refresh());
          }
        },
        removeItem: async () => undefined,
        watch: () => () => undefined,
      },
      marks: { getItem: () => null, setItem: () => undefined },
      newId: () => `id-${++made}`,
    });
    membership.getState();
    tabs.push(membership);
    return membership;
  }
  return { server, device, openTab, under };
}

const codeOf = (number: number) => String(number).padStart(28, 'A');
const keptBy = (device: Readonly<{ kept: string | null }>) =>
  device.kept === null ? undefined : JSON.parse(device.kept);

/** Two tabs that get into a space at about the same moment, each in its own way. */
async function runOrder(seed: number, habits: Habits) {
  const random = createRandom(seed);
  const { server, device, openTab, under } = createWorld(random, habits);
  async function getIn(tab: MembershipStore) {
    await new Promise((resolve) => setTimeout(resolve, under(4 * SECOND)));
    const controller = new AbortController();
    if (habits.cancels && random() < 0.3) {
      setTimeout(() => controller.abort(), under(6 * SECOND));
    }
    const way = random();
    if (habits.withGoogle && way < 0.4) {
      await tab.enterWithGoogle(PROOF, controller.signal);
    } else if (habits.withGoogle && way < 0.6) {
      await tab.createWithGoogle(PROOF);
    } else if (way < 0.8) {
      await tab.joinSpace(codeOf(1), controller.signal);
    } else {
      await tab.createSpace();
    }
    if (random() < 0.3) {
      await tab.replaceCode();
    }
  }

  const tabs = [openTab(), openTab()];
  let hadCode: string | undefined;
  const gettingIn = Promise.all(tabs.map(getIn));
  for (let second = 0; second < 150; second++) {
    await jest.advanceTimersByTimeAsync(SECOND);
    const kept = keptBy(device);
    // The code of a space isn't forgotten while the device stays in it.
    if (hadCode !== undefined && kept !== undefined && kept.code === undefined) {
      const space = server.places.get(kept.token);
      expect({ seed, lost: server.codes.get(String(space)) }).not.toEqual({ seed, lost: hadCode });
    }
    hadCode = kept?.code;
  }
  await gettingIn;

  server.isCalm = true;
  const [tab] = tabs;
  const stop = tab.settleDoubt();
  await jest.advanceTimersByTimeAsync(300 * SECOND);
  stop();
  const kept = keptBy(device);
  if (kept === undefined) {
    return;
  }
  const space = server.places.get(kept.token);
  if (space === undefined) {
    // It only got here after the server had put another in its place, whose answer was lost or came to a
    // tab where nobody waited. Nobody can know it: the card will say that this device was removed.
    expect({ seed, isKnown: habits.losesAnswers || server.gaveBackUnseen }).toMatchObject({
      isKnown: true,
    });
    return;
  }
  // Shown as good only if it works, and none is in doubt if it does.
  if (kept.code !== undefined) {
    const isCurrent = parseSyncCode(kept.code) === server.codes.get(space);
    expect({ seed, codeMayBeOld: kept.codeMayBeOld }).toEqual({ seed, codeMayBeOld: !isCurrent });
  }
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it.each([
  ['with codes', { withGoogle: false, losesAnswers: false, cancels: false }],
  ['with Google too', { withGoogle: true, losesAnswers: false, cancels: false }],
  ['with lost answers', { withGoogle: true, losesAnswers: true, cancels: false }],
  ['with people who cancel', { withGoogle: true, losesAnswers: false, cancels: true }],
] satisfies [string, Habits][])(
  'two tabs end in a space that works, with a code only if it does, %s',
  async (_, habits) => {
    for (const seed of SEEDS) {
      await runOrder(seed, habits);
      jest.clearAllTimers();
    }
  },
);
