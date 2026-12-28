import type { Entry, SyncClient } from '../client';
import {
  createMembershipStore,
  MEMBERSHIP_KEY,
  type MembershipState,
  type MembershipStorage,
  type MembershipStore,
} from '../membership';
import { FIRST_SYNC_KEY } from '../sync-access';

const codeOf = (letter: string) => letter.repeat(28);
const shown = (letter: string) => Array.from({ length: 7 }, () => letter.repeat(4)).join('-');
const [A, B] = ['A', 'B'].map((letter): Entry => ({
  code: codeOf(letter),
  token: `token-${letter}`,
}));

/** A device's two storages, which several tabs may share. */
function createDevice() {
  const tabs = new Set<() => void>();
  const marks = new Map<string, string>();
  const working: Readonly<{ kept: string | null }> = { kept: null };
  const device = {
    ...working,
    canRead: true,
    canWrite: true,
    marks,
    tabs,
    /** Uninstalls the app on iOS: only the secure storage stays. */
    reinstall: () => marks.clear(),
  };
  const check = (works: boolean) => {
    if (!works) {
      throw new Error('The storage refuses');
    }
  };

  /** Opens the app, or one more tab. */
  function open(answers: Partial<SyncClient> = {}) {
    const change = (text: string | null) => {
      check(device.canWrite);
      device.kept = text;
      tabs.forEach((tell) => tell !== refreshOwn && tell());
    };
    let refreshOwn: (() => void) | undefined;
    const storage: MembershipStorage = {
      getItem() {
        check(device.canRead);
        return device.kept;
      },
      // The other key is only for trying whether something can be written.
      setItem: (key, text) => (key === MEMBERSHIP_KEY ? change(text) : check(device.canWrite)),
      removeItem: async () => change(null),
      watch(_key, onChange) {
        refreshOwn = onChange;
        tabs.add(onChange);
        return () => tabs.delete(onChange);
      },
    };
    const client = {
      createSpace: jest.fn(async () => A),
      joinSpace: jest.fn(async () => B),
      replaceCode: jest.fn(async () => ({ code: codeOf('C') })),
      disconnect: jest.fn(async () => ({ done: true }) as const),
      getTicket: jest.fn(async () => ({ ticket: 'ticket', serverTime: 1 })),
      ...answers,
    } satisfies SyncClient;
    const membership = createMembershipStore({
      client,
      storage,
      marks: {
        getItem: (key) => marks.get(key) ?? null,
        setItem(key, value) {
          check(device.canWrite);
          marks.set(key, value);
        },
      },
      newId: () => `id-${++ids}`,
    });
    return { membership, client };
  }
  return Object.assign(device, { open });
}
let ids = 0;

function accessOf(membership: MembershipStore) {
  const state = membership.getState();
  if (state.status !== 'member') {
    throw new Error(`Not a member: ${state.status}`);
  }
  return state.access;
}

const member = (letter: string, codeMayBeOld = false): MembershipState => ({
  status: 'member',
  id: expect.any(String),
  code: shown(letter),
  codeMayBeOld,
  access: expect.any(Object),
});

it('creates a space and keeps it', async () => {
  const device = createDevice();
  const { membership, client } = device.open();
  const onChange = jest.fn();
  membership.watch(onChange);
  expect(membership.getState()).toEqual({ status: 'none' });
  expect(await membership.createSpace()).toEqual({ code: shown('A') });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(membership.getState()).toEqual(member('A'));
  expect(membership.getState()).toBe(membership.getState());

  const { signal } = new AbortController();
  await accessOf(membership).getTicket(signal);
  expect(client.getTicket).toHaveBeenCalledWith(A.token, signal);
  expect(device.open().membership.getState()).toEqual(member('A'));
});

it('goes on when who watches fails', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const { membership, client } = createDevice().open();
  membership.watch(() => {
    throw new Error('Broken screen');
  });
  const onChange = jest.fn();
  membership.watch(onChange);
  expect(await membership.createSpace()).toEqual({ code: shown('A') });
  expect(await membership.disconnect()).toEqual({ toldServer: true });
  expect(client.disconnect).toHaveBeenCalledWith(A.token);
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(log).toHaveBeenCalledTimes(2);
  log.mockRestore();
});

it('keeps nothing when the server refuses', async () => {
  const device = createDevice();
  const { membership } = device.open({ joinSpace: async () => ({ error: 'code_not_found' }) });
  expect(await membership.joinSpace('x')).toEqual({ error: 'code_not_found' });
  expect(membership.getState()).toEqual({ status: 'none' });
  expect(device.kept).toBeNull();
});

it('does one thing at a time, and never replaces a space by itself', async () => {
  const { membership, client } = createDevice().open();
  const creating = membership.createSpace();
  expect(await membership.joinSpace('x')).toEqual({ error: 'busy' });
  expect(await membership.disconnect()).toEqual({ error: 'busy' });
  await creating;
  expect(await membership.joinSpace('x')).toEqual({ error: 'already_member' });
  expect(client.joinSpace).not.toHaveBeenCalled();
});

describe('the mark of the first sync', () => {
  it('stays until the device joins again, also in the same space', async () => {
    const device = createDevice();
    const { membership } = device.open();
    await membership.joinSpace('x');
    const access = accessOf(membership);
    expect(access.firstSyncDone()).toBe(false);
    access.markFirstSyncDone();
    expect(access.firstSyncDone()).toBe(true);
    expect(accessOf(device.open().membership).firstSyncDone()).toBe(true);

    await membership.disconnect();
    await membership.joinSpace('x');
    expect(accessOf(membership)).not.toBe(access);
    expect(accessOf(membership).firstSyncDone()).toBe(false);
    expect(accessOf(device.open().membership).firstSyncDone()).toBe(false);
  });

  it('does not outlive the recipes when the membership does', async () => {
    const device = createDevice();
    const { membership } = device.open();
    await membership.createSpace();
    accessOf(membership).markFirstSyncDone();
    device.reinstall();
    const opened = device.open().membership;
    expect(opened.getState()).toEqual(member('A'));
    expect(accessOf(opened).firstSyncDone()).toBe(false);
  });

  it('means nothing when only the recipes were restored', async () => {
    const device = createDevice();
    const { membership } = device.open();
    await membership.createSpace();
    accessOf(membership).markFirstSyncDone();
    device.kept = null;
    const opened = device.open().membership;
    expect(opened.getState()).toEqual({ status: 'none' });
    await opened.joinSpace('x');
    expect(accessOf(opened).firstSyncDone()).toBe(false);
  });

  it('throws if it cannot be written, and is not done', async () => {
    const device = createDevice();
    const { membership } = device.open();
    await membership.createSpace();
    device.canWrite = false;
    const { markFirstSyncDone, firstSyncDone } = accessOf(membership);
    expect(markFirstSyncDone).toThrow('refuses');
    expect(firstSyncDone()).toBe(false);
    expect(device.marks.has(FIRST_SYNC_KEY)).toBe(false);
  });
});

describe('replacing the code', () => {
  it('keeps the same access, so the connection goes on', async () => {
    const { membership } = createDevice().open();
    await membership.createSpace();
    const access = accessOf(membership);
    access.markFirstSyncDone();
    expect(await membership.replaceCode()).toEqual({ code: shown('C') });
    expect(membership.getState()).toEqual(member('C'));
    expect(accessOf(membership)).toBe(access);
    expect(access.firstSyncDone()).toBe(true);
  });

  it('says that the old code may not work if the answer is lost', async () => {
    const device = createDevice();
    const { membership } = device.open({
      replaceCode: async () => {
        // The app could close at this moment.
        expect(device.open().membership.getState()).toEqual(member('A', true));
        return { code: codeOf('D') };
      },
    });
    await membership.createSpace();
    expect(await membership.replaceCode()).toEqual({ code: shown('D') });
    expect(membership.getState()).toEqual(member('D'));

    const lost = device.open({ replaceCode: async () => ({ error: 'offline' }) }).membership;
    expect(await lost.replaceCode()).toEqual({ error: 'offline' });
    expect(lost.getState()).toEqual(member('D', true));
    expect(await device.open().membership.replaceCode()).toEqual({ code: shown('C') });
  });

  it.each([
    ['daily_limit', false],
    ['unavailable', true],
    ['revoked', true],
  ] as const)('after %s, whether the code is in doubt is %s', async (error, codeMayBeOld) => {
    const { membership } = createDevice().open({ replaceCode: async () => ({ error }) });
    await membership.createSpace();
    expect(await membership.replaceCode()).toEqual({ error });
    expect(membership.getState()).toEqual(member('A', codeMayBeOld));
  });

  it('asks for nothing if it could not keep the new one', async () => {
    const device = createDevice();
    const { membership, client } = device.open();
    expect(await membership.replaceCode()).toEqual({ error: 'not_member' });
    await membership.createSpace();
    device.canWrite = false;
    expect(await membership.replaceCode()).toEqual({ error: 'storage' });
    expect(client.replaceCode).not.toHaveBeenCalled();
    expect(membership.getState()).toEqual(member('A'));
  });

  it('hands over the code if it cannot be kept in the end', async () => {
    const device = createDevice();
    const { membership } = device.open({
      replaceCode: async () => {
        device.canWrite = false;
        return { code: codeOf('C') };
      },
    });
    await membership.createSpace();
    expect(await membership.replaceCode()).toEqual({ error: 'not_saved', code: shown('C') });
    expect(membership.getState()).toEqual(member('A', true));
  });
});

describe('storage that fails', () => {
  it('hands over the code of a space that cannot be kept', async () => {
    const device = createDevice();
    const { membership } = device.open({
      createSpace: async () => {
        device.canWrite = false;
        return A;
      },
    });
    expect(await membership.createSpace()).toEqual({ error: 'not_saved', code: shown('A') });
    expect(membership.getState()).toEqual({ status: 'none' });
  });

  it('asks for no space if this device could not keep it', async () => {
    const device = createDevice();
    device.canWrite = false;
    const { membership, client } = device.open();
    expect(await membership.createSpace()).toEqual({ error: 'storage' });
    expect(await membership.joinSpace('x')).toEqual({ error: 'storage' });
    expect(client.createSpace).not.toHaveBeenCalled();
    expect(client.joinSpace).not.toHaveBeenCalled();
  });

  it('gets over a first read that failed when it is told to read again', async () => {
    const device = createDevice();
    await device.open().membership.createSpace();
    device.canRead = false;
    const { membership } = device.open();
    const onChange = jest.fn();
    membership.watch(onChange);
    expect(membership.getState()).toEqual({ status: 'unreadable' });
    device.canRead = true;
    device.tabs.forEach((tell) => tell());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(membership.getState()).toEqual(member('A'));
  });

  it('does not take what it cannot read for nothing, nor writes over it', async () => {
    const device = createDevice();
    await device.open().membership.createSpace();
    device.canRead = false;
    const { membership, client } = device.open();
    expect(membership.getState()).toEqual({ status: 'unreadable' });
    expect(await membership.createSpace()).toEqual({ error: 'storage' });
    expect(await membership.replaceCode()).toEqual({ error: 'storage' });
    expect(client.createSpace).not.toHaveBeenCalled();
    device.canRead = true;
    membership.refresh();
    expect(membership.getState()).toEqual(member('A'));

    device.canRead = false;
    membership.refresh();
    expect(membership.getState()).toEqual(member('A'));
  });

  it.each(['', '{"id":"id","token":"tok', '{"id":"id","token":"token"}', 'null'])(
    'can throw away the damaged %j',
    async (text) => {
      const log = jest.spyOn(console, 'error');
      const device = createDevice();
      device.kept = text;
      const { membership, client } = device.open();
      expect(membership.getState()).toEqual({ status: 'unreadable' });
      expect(await membership.disconnect()).toEqual({ toldServer: false });
      expect(client.disconnect).not.toHaveBeenCalled();
      expect(membership.getState()).toEqual({ status: 'none' });
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    },
  );
});

describe('joining, when nobody waits for the answer any more', () => {
  /** Joins, and says when the answer comes. */
  function joining(answers: Partial<SyncClient> = {}) {
    let arrive: (entry: Awaited<ReturnType<SyncClient['joinSpace']>>) => void = () => undefined;
    const device = createDevice();
    const { membership, client } = device.open({
      joinSpace: () => new Promise((resolve) => (arrive = resolve)),
      ...answers,
    });
    const controller = new AbortController();
    const answer = membership.joinSpace('x', controller.signal);
    return { device, membership, client, controller, answer, arrive };
  }

  it('leaves with the new token, and is never a member', async () => {
    const { device, membership, client, controller, answer, arrive } = joining();
    const onChange = jest.fn();
    membership.watch(onChange);
    controller.abort();
    arrive(B);
    expect(await answer).toEqual({ error: 'cancelled' });
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(client.disconnect).toHaveBeenCalledWith(B.token);
    expect(device.kept).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(await membership.createSpace()).toEqual({ code: shown('A') });
  });

  it('does nothing else if it can not leave, or did not join', async () => {
    const failing = joining({ disconnect: jest.fn(async () => ({ error: 'offline' }) as const) });
    failing.controller.abort();
    failing.arrive(B);
    expect(await failing.answer).toEqual({ error: 'cancelled' });
    expect(failing.membership.getState()).toEqual({ status: 'none' });

    const refused = joining();
    refused.controller.abort();
    refused.arrive({ error: 'code_not_found' });
    expect(await refused.answer).toEqual({ error: 'cancelled' });
    expect(refused.client.disconnect).not.toHaveBeenCalled();
  });

  it('stays if that was only after it was saved', async () => {
    const { membership, client, controller, answer, arrive } = joining();
    arrive(B);
    expect(await answer).toEqual({ code: shown('B') });
    controller.abort();
    expect(membership.getState()).toEqual(member('B'));
    expect(client.disconnect).not.toHaveBeenCalled();
  });
});

describe('disconnecting', () => {
  it('forgets first, and then tells the server', async () => {
    const device = createDevice();
    const disconnect = jest.fn(async () => {
      expect(device.kept).toBeNull();
      expect(membership.getState()).toEqual({ status: 'none' });
      return { done: true } as const;
    });
    const { membership } = device.open({ disconnect });
    await membership.createSpace();
    expect(await membership.disconnect()).toEqual({ toldServer: true });
    expect(disconnect).toHaveBeenCalledWith(A.token);
  });

  it.each([
    ['offline', false],
    ['unavailable', false],
    ['revoked', true],
  ] as const)('leaves the space also when the answer is %s', async (error, toldServer) => {
    const { membership } = createDevice().open({ disconnect: async () => ({ error }) });
    await membership.createSpace();
    expect(await membership.disconnect()).toEqual({ toldServer });
    expect(membership.getState()).toEqual({ status: 'none' });
  });

  it('changes nothing if it cannot forget', async () => {
    const device = createDevice();
    const { membership, client } = device.open();
    await membership.createSpace();
    device.canWrite = false;
    expect(await membership.disconnect()).toEqual({ error: 'storage' });
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(membership.getState()).toEqual(member('A'));
  });
});

describe('two tabs', () => {
  it('follow each other while someone watches', async () => {
    const device = createDevice();
    const one = device.open().membership;
    const two = device.open().membership;
    expect(two.getState()).toEqual({ status: 'none' });
    await one.createSpace();
    const onChange = jest.fn();
    const stop = two.watch(onChange);
    expect(two.getState()).toEqual(member('A')); // It missed that one.
    onChange.mockClear();
    await one.disconnect();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(two.getState()).toEqual({ status: 'none' });
    stop();
    expect(device.tabs.size).toBe(0);
  });

  it('do not trust a first sync that another one did after they loaded their recipes', async () => {
    const device = createDevice();
    const [one, two, late] = [1, 2, 3].map(() => device.open().membership);
    await one.createSpace();
    expect(accessOf(two).firstSyncDone()).toBe(false);
    accessOf(one).markFirstSyncDone();
    expect(accessOf(one).firstSyncDone()).toBe(true);
    expect(accessOf(two).firstSyncDone()).toBe(false);
    // This one was frozen, and only now sees that there is a space.
    expect(accessOf(late).firstSyncDone()).toBe(false);
    accessOf(late).markFirstSyncDone();
    expect(accessOf(late).firstSyncDone()).toBe(true);
    // Opened now, it loads what the first sync saved.
    expect(accessOf(device.open().membership).firstSyncDone()).toBe(true);
  });

  it.each([
    ['swapped', { code: codeOf('D') }, { error: 'code_in_doubt' }, 'D'],
    ['lost', { error: 'offline' }, { error: 'offline' }, 'C'],
  ] as const)(
    'know that no code is sure when both replace it and the last answer is %s',
    async (_case, lastAnswer, result, letter) => {
      const device = createDevice();
      const other = device.open().membership;
      let answerLast = () => {};
      const { membership } = device.open({
        replaceCode: () => new Promise((resolve) => (answerLast = () => resolve(lastAnswer))),
      });
      await membership.createSpace();
      const last = membership.replaceCode();
      expect(await other.replaceCode()).toEqual({ error: 'code_in_doubt' });
      answerLast();
      expect(await last).toEqual(result);
      expect(membership.getState()).toEqual(member(letter, true));
      expect(device.open().membership.getState()).toEqual(member(letter, true));
      // Asking once more settles it.
      expect(await device.open().membership.replaceCode()).toEqual({ code: shown('C') });
      expect(device.open().membership.getState()).toEqual(member('C'));
    },
  );

  describe('when one is closed before its answer comes', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());
    const never = () => new Promise<never>(() => undefined);

    it.each(['before', 'after'])('and asked %s the other one', async (order) => {
      const device = createDevice();
      const closed = device.open({ replaceCode: never }).membership;
      await closed.createSpace();
      const { membership } = device.open({
        replaceCode: async () => {
          if (order === 'after') void closed.replaceCode();
          return { code: codeOf('C') };
        },
      });
      if (order === 'before') void closed.replaceCode();
      expect(await membership.replaceCode()).toEqual({ error: 'code_in_doubt' });
      expect(device.open().membership.getState()).toEqual(member('C', true));
      // The closed one can't change it any more, and then a new code is a good one.
      jest.advanceTimersByTime(60_000);
      expect(await device.open().membership.replaceCode()).toEqual({ code: shown('C') });
      expect(device.open().membership.getState()).toEqual(member('C'));
    });

    it('and the server refuses the other one', async () => {
      const device = createDevice();
      const closed = device.open({ replaceCode: never }).membership;
      await closed.createSpace();
      const { membership } = device.open({
        replaceCode: async () => {
          void closed.replaceCode();
          return { error: 'daily_limit' };
        },
      });
      expect(await membership.replaceCode()).toEqual({ error: 'daily_limit' });
      expect(membership.getState()).toEqual(member('A', true));
    });

    it('and this device can not keep the code of the other one', async () => {
      const device = createDevice();
      const closed = device.open({ replaceCode: never }).membership;
      await closed.createSpace();
      void closed.replaceCode();
      const { membership } = device.open({
        replaceCode: async () => {
          device.canWrite = false;
          return { code: codeOf('C') };
        },
      });
      expect(await membership.replaceCode()).toEqual({ error: 'code_in_doubt' });
    });
  });

  it('settle a doubt that an earlier version of the app kept', async () => {
    const device = createDevice();
    device.kept = JSON.stringify({ ...A, id: 'old', codeMayBeOld: true });
    const { membership } = device.open();
    expect(membership.getState()).toEqual(member('A', true));
    expect(await membership.replaceCode()).toEqual({ code: shown('C') });
    expect(membership.getState()).toEqual(member('C'));
  });

  it('keep the space of the one that finished first', async () => {
    const device = createDevice();
    const { membership, client } = device.open({
      createSpace: async () => {
        await device.open().membership.joinSpace('x');
        return A;
      },
    });
    expect(await membership.createSpace()).toEqual({ error: 'already_member' });
    expect(client.disconnect).toHaveBeenCalledWith(A.token);
    expect(membership.getState()).toEqual(member('B'));
  });

  it('keep the newest token when both joined the same space', async () => {
    const device = createDevice();
    const { membership, client } = device.open({
      joinSpace: async () => {
        await device.open().membership.joinSpace('x');
        return { ...B, token: 'newest' };
      },
    });
    expect(await membership.joinSpace('x')).toEqual({ code: shown('B') });
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(device.kept).toContain('newest');
  });

  it('do not lose a new code if the other one left meanwhile', async () => {
    const device = createDevice();
    const { membership } = device.open({
      replaceCode: async () => {
        await device.open().membership.disconnect();
        return { code: codeOf('C') };
      },
    });
    await membership.createSpace();
    expect(await membership.replaceCode()).toEqual({ error: 'not_saved', code: shown('C') });
    expect(membership.getState()).toEqual({ status: 'none' });
    expect(device.kept).toBeNull();
  });
});
