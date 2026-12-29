import type { TicketAnswer } from '@/sync/access';

import type { Entry, SyncClient } from '../client';
import {
  createMembershipStore,
  MEMBERSHIP_KEY,
  type MembershipState,
  type MembershipStorage,
  type MembershipStore,
  msUntilSettled,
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
      hasGoogle: jest.fn(async () => true),
      enterWithGoogle: jest.fn(async () => ({ token: 'token-G' })),
      createWithGoogle: jest.fn(async () => A),
      linkGoogle: jest.fn(async () => ({ done: true }) as const),
      unlinkGoogle: jest.fn(async () => ({ done: true }) as const),
      replaceCode: jest.fn(async () => ({ code: codeOf('C') })),
      disconnect: jest.fn(async () => ({ done: true }) as const),
      deleteSpace: jest.fn(async () => ({ done: true }) as const),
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

const idOf = (membership: MembershipStore) => {
  const state = membership.getState();
  return state.status === 'member' ? state.id : 'none';
};
/** As when the person was asked just now. */
const deleteNow = (membership: MembershipStore) => membership.deleteCloudData(idOf(membership));

const member = (letter: string, codeMayBeOld = false, codeIsOld = false): MembershipState =>
  expect.objectContaining({
    status: 'member',
    id: expect.any(String),
    code: shown(letter),
    codeMayBeOld,
    codeIsOld,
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
  expect(client.getTicket).toHaveBeenCalledWith(A.token, signal, A.code);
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
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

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
    // The server may still run that request, after the next one.
    expect(await device.open().membership.replaceCode()).toEqual({ error: 'code_in_doubt' });
    expect(device.open().membership.getState()).toEqual(member('C', true));
    jest.advanceTimersByTime(60_000);
    expect(await device.open().membership.replaceCode()).toEqual({ code: shown('C') });
  });

  it('waits a minute from when the answer was given up, as the device may have slept', async () => {
    const device = createDevice();
    const { membership } = device.open({
      replaceCode: async () => {
        jest.advanceTimersByTime(10 * 60_000);
        return { error: 'offline' };
      },
    });
    await membership.createSpace();
    await membership.replaceCode();
    jest.advanceTimersByTime(59_000);
    expect(await device.open().membership.replaceCode()).toEqual({ error: 'code_in_doubt' });
  });

  it('stays in doubt after a refusal, if it was before', async () => {
    const device = createDevice();
    device.kept = JSON.stringify({ ...A, id: 'old', codeMayBeOld: true });
    const { membership } = device.open({ replaceCode: async () => ({ error: 'daily_limit' }) });
    expect(await membership.replaceCode()).toEqual({ error: 'daily_limit' });
    expect(membership.getState()).toEqual(member('A', true));
  });

  it('does not wait for a request noted before the clock was set back', async () => {
    const device = createDevice();
    const asking = [{ id: 'lost', at: Date.now() + 10 * 60_000, isMixed: false }];
    device.kept = JSON.stringify({ ...A, id: 'old', codeMayBeOld: true, asking });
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

  it.each(['', '{"id":"id","token":"tok', '{"id":"id","token":"token","code":5}', 'null'])(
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

it('says when the last request was noted, for as long as its answer does not come', async () => {
  jest.useFakeTimers();
  const device = createDevice();
  let answer = {};
  const { membership } = device.open({
    replaceCode: async () => {
      answer = { ...membership.getState() };
      return { error: 'offline' };
    },
  });
  await membership.createSpace();
  expect(membership.getState()).toHaveProperty('askedAt', undefined);
  const at = Date.now();
  await membership.replaceCode();
  expect(answer).toMatchObject({ askedAt: at });
  expect(msUntilSettled(at)).toBe(60_000);
  jest.advanceTimersByTime(59_000);
  expect(msUntilSettled(at)).toBe(1_000);
  jest.advanceTimersByTime(1_000);
  expect(msUntilSettled(at)).toBe(0);
  expect(msUntilSettled(Date.now() + 10 * 60_000)).toBe(0); // The clock was set back.
  expect(msUntilSettled()).toBe(0);
  // When the app opens again it is still there, although it no longer counts.
  expect(device.open().membership.getState()).toMatchObject({ askedAt: at });
  jest.useRealTimers();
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

describe('deleting the data in the cloud', () => {
  it('asks nothing if the device is in another space than the one asked about', async () => {
    const device = createDevice();
    const { membership, client } = device.open();
    const other = device.open().membership;
    await membership.createSpace();
    const asked = idOf(membership);
    await other.disconnect();
    await other.joinSpace('b');
    membership.refresh();
    accessOf(membership).markFirstSyncDone();
    expect(await membership.deleteCloudData(asked)).toEqual({ error: 'not_member' });
    expect(client.deleteSpace).not.toHaveBeenCalled();
    expect(membership.getState()).toEqual(member('B'));
  });

  it('forgets the space only once the server has done it', async () => {
    const device = createDevice();
    const deleteSpace = jest.fn(async () => {
      expect(membership.getState()).toEqual(member('A'));
      return { done: true } as const;
    });
    const { membership, client } = device.open({ deleteSpace });
    await membership.createSpace();
    accessOf(membership).markFirstSyncDone();
    expect(await deleteNow(membership)).toEqual({ deleted: true });
    expect(deleteSpace).toHaveBeenCalledWith(A.token);
    expect(client.disconnect).not.toHaveBeenCalled(); // There is nothing left to leave.
    expect(device.kept).toBeNull();
    expect(membership.getState()).toEqual({ status: 'none', wasDeleted: true });
    expect(await membership.createSpace()).toEqual({ code: shown('A') });
  });

  it('asks nothing until the first sync is done, as the cloud may have the only copy', async () => {
    const { membership, client } = createDevice().open();
    await membership.joinSpace('b');
    expect(await deleteNow(membership)).toEqual({ error: 'first_sync' });
    expect(client.deleteSpace).not.toHaveBeenCalled();
    expect(membership.getState()).toEqual(member('B'));
    accessOf(membership).markFirstSyncDone();
    expect(await deleteNow(membership)).toEqual({ deleted: true });
    // The mark is of that space only.
    await membership.joinSpace('b');
    expect(await deleteNow(membership)).toEqual({ error: 'first_sync' });
  });

  it.each(['offline', 'unavailable', 'revoked'] as const)(
    'keeps the token to ask again when the answer is %s',
    async (error) => {
      const deleteSpace = jest
        .fn<ReturnType<SyncClient['deleteSpace']>, [string]>()
        .mockResolvedValueOnce({ error })
        .mockResolvedValueOnce({ done: true });
      const { membership } = createDevice().open({ deleteSpace });
      await membership.createSpace();
      accessOf(membership).markFirstSyncDone();
      expect(await deleteNow(membership)).toEqual({ error });
      expect(membership.getState()).toEqual(member('A'));
      expect(await deleteNow(membership)).toEqual({ deleted: true });
      expect(deleteSpace.mock.calls).toEqual([[A.token], [A.token]]);
    },
  );

  it('asks once for two presses, and nothing outside a space', async () => {
    const { membership, client } = createDevice().open();
    expect(await deleteNow(membership)).toEqual({ error: 'not_member' });
    expect(client.deleteSpace).not.toHaveBeenCalled();
    await membership.createSpace();
    accessOf(membership).markFirstSyncDone();
    const both = [deleteNow(membership), deleteNow(membership)];
    expect(await Promise.all(both)).toEqual([{ deleted: true }, { error: 'busy' }]);
    expect(client.deleteSpace).toHaveBeenCalledTimes(1);
  });

  it('says that it is done also if this device can not forget it', async () => {
    const device = createDevice();
    const { membership } = device.open();
    await membership.createSpace();
    accessOf(membership).markFirstSyncDone();
    device.canWrite = false;
    expect(await deleteNow(membership)).toEqual({ deleted: true });
    expect(membership.getState()).toEqual(member('A'));
  });

  it('leaves alone the space that another tab has joined meanwhile', async () => {
    const device = createDevice();
    const other = device.open().membership;
    const { membership } = device.open({
      async deleteSpace() {
        await other.disconnect();
        await other.joinSpace('b');
        return { done: true };
      },
    });
    await membership.createSpace();
    accessOf(membership).markFirstSyncDone();
    expect(await deleteNow(membership)).toEqual({ deleted: true });
    expect(membership.getState()).toEqual(member('B'));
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

  it('know whether another one deleted the space or only left it', async () => {
    const device = createDevice();
    const [one, two] = [device.open().membership, device.open().membership];
    two.watch(() => undefined);
    await one.createSpace();
    accessOf(one).markFirstSyncDone();
    await deleteNow(one);
    expect(two.getState()).toEqual({ status: 'none', wasDeleted: true });
    await one.createSpace();
    await one.disconnect();
    expect(two.getState()).toEqual({ status: 'none' });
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
    ['gets a code', { code: codeOf('D') }, { error: 'code_in_doubt' }],
    ['is refused', { error: 'daily_limit' }, { error: 'daily_limit' }],
  ] as const)(
    'remember a request of a closed one after another %s',
    async (_case, reply, result) => {
      const device = createDevice();
      const closed = device.open({ replaceCode: () => new Promise(() => undefined) }).membership;
      await closed.createSpace();
      void closed.replaceCode();
      const second = device.open({ replaceCode: async () => reply }).membership;
      expect(await second.replaceCode()).toEqual(result);
      expect(await device.open().membership.replaceCode()).toEqual({ error: 'code_in_doubt' });
    },
  );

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
      // Asking once more settles it, when the server can't run the lost one any more.
      const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      expect(await device.open().membership.replaceCode()).toEqual({ code: shown('C') });
      now.mockRestore();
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
      expect(await membership.replaceCode()).toEqual({
        error: 'not_saved',
        code: shown('C'),
        mayBeOld: true,
      });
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

  it('keep the place of one that got in with Google meanwhile', async () => {
    const device = createDevice();
    const place = JSON.stringify({ id: 'google', token: 'token-G' });
    const { membership, client } = device.open({
      createSpace: async () => {
        device.kept = place;
        return A;
      },
    });
    expect(await membership.createSpace()).toEqual({ error: 'already_member' });
    expect(client.disconnect).toHaveBeenCalledWith(A.token);
    expect(device.kept).toBe(place);
  });

  it('keep the newest token when both joined the same space', async () => {
    const device = createDevice();
    const { membership, client } = device.open({
      joinSpace: async () => {
        await device.open().membership.joinSpace('x');
        return { ...B, token: 'newest' };
      },
      getTicket: async () => ({ error: 'revoked' }),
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

describe('what the server says of the kept code with each ticket', () => {
  const { signal } = new AbortController();
  const ticket = { ticket: 'ticket', serverTime: 1 };
  /** A server that answers this, after doing something. */
  const saying = (codeIsCurrent?: boolean, before = async (): Promise<unknown> => undefined) => ({
    getTicket: jest.fn(async () => {
      await before();
      return codeIsCurrent === undefined ? ticket : { ...ticket, codeIsCurrent };
    }),
  });
  function createKept(note: object = {}) {
    const device = createDevice();
    device.kept = JSON.stringify({ ...A, id: 'one', codeMayBeOld: false, ...note });
    return device;
  }
  const running = () => [{ id: 'running', at: Date.now(), isMixed: false }];

  it.each([
    ['old', false, false, true],
    ['old', false, true, true],
    ['current', true, false, false],
    ['current', true, true, false],
    ['nothing', undefined, false, false],
    ['nothing', undefined, true, true],
  ])('%s (%s), with a doubt before: %s', async (_case, codeIsCurrent, before, after) => {
    const device = createKept({ codeMayBeOld: before });
    const { membership } = device.open(saying(codeIsCurrent));
    const access = accessOf(membership);
    const onChange = jest.fn();
    membership.watch(onChange);
    expect(await access.getTicket(signal)).toMatchObject(ticket);
    expect(membership.getState()).toEqual(member('A', after, codeIsCurrent === false));
    // Also if the doubt was there already, now that it is sure.
    expect(onChange).toHaveBeenCalledTimes(before !== after || codeIsCurrent === false ? 1 : 0);
    onChange.mockClear();
    await access.getTicket(signal);
    expect(onChange).not.toHaveBeenCalled();
    expect(device.open().membership.getState()).toEqual(member('A', after));
    expect(accessOf(membership)).toBe(access);
  });

  it('is not enough while a request may still change it, also if it ends meanwhile', async () => {
    jest.useFakeTimers();
    const device = createKept({ codeMayBeOld: true, asking: running() });
    const { membership } = device.open(
      saying(true, async () => void jest.advanceTimersByTime(60_000)),
    );
    await accessOf(membership).getTicket(signal);
    expect(membership.getState()).toEqual(member('A', true));
    await accessOf(membership).getTicket(signal);
    expect(membership.getState()).toEqual(member('A'));
    jest.useRealTimers();
  });

  it('is not enough if another tab asked since, however late the answer comes', async () => {
    jest.useFakeTimers();
    const device = createKept({ codeMayBeOld: true });
    const { membership } = device.open(
      saying(true, async () => {
        await device
          .open({ replaceCode: async () => ({ error: 'offline' }) })
          .membership.replaceCode();
        jest.advanceTimersByTime(10 * 60_000); // This tab was frozen.
      }),
    );
    await accessOf(membership).getTicket(signal);
    expect(membership.getState()).toEqual(member('A', true));
    jest.useRealTimers();
  });

  it('is not enough if a request from before the device slept is given up meanwhile', async () => {
    jest.useFakeTimers();
    let giveUp: () => void = () => undefined;
    let replacing: Promise<unknown> = Promise.resolve();
    const { membership } = createKept().open({
      replaceCode: () => new Promise((resolve) => (giveUp = () => resolve({ error: 'offline' }))),
      ...saying(true, async () => {
        giveUp();
        await replacing;
      }),
    });
    replacing = membership.replaceCode();
    jest.setSystemTime(Date.now() + 10 * 60_000); // It slept, so the request looks ended.
    await accessOf(membership).getTicket(signal);
    expect(membership.getState()).toMatchObject({ codeMayBeOld: true });
    jest.useRealTimers();
  });

  it.each([true, false])('is ignored if there is another code by now (%s)', async (isCurrent) => {
    const device = createKept({ codeMayBeOld: true });
    const { membership } = device.open(
      saying(isCurrent, () => device.open().membership.replaceCode()),
    );
    await accessOf(membership).getTicket(signal);
    expect(membership.getState()).toEqual(member('C'));
  });

  it('is ignored if the device left, or joined again', async () => {
    const device = createKept();
    const { membership, client } = device.open(
      saying(false, () => device.open().membership.disconnect()),
    );
    const access = accessOf(membership);
    expect(await access.getTicket(signal)).toMatchObject(ticket);
    expect(device.kept).toBeNull();
    const text = JSON.stringify({ ...B, id: 'two', codeMayBeOld: false });
    device.kept = text;
    await access.getTicket(signal);
    // The old access never sends the code of the new space.
    expect(client.getTicket).toHaveBeenLastCalledWith(A.token, signal, undefined);
  });

  it('is ignored if the device joined again meanwhile, also with the same code', async () => {
    const device = createKept({ codeMayBeOld: true });
    const { membership } = device.open(
      saying(true, async () => {
        device.kept = JSON.stringify({ ...A, id: 'two', codeMayBeOld: true });
      }),
    );
    await accessOf(membership).getTicket(signal);
    expect(membership.getState()).toMatchObject({ id: 'two', codeMayBeOld: true });
  });

  it.each(['canRead', 'canWrite'] as const)('never stops the connection: no %s', async (can) => {
    const device = createKept();
    const { kept } = device;
    let works = false;
    const { membership } = device.open(saying(false, async () => void (device[can] = works)));
    expect(await accessOf(membership).getTicket(signal)).toMatchObject(ticket);
    expect(device.kept).toBe(kept);
    // Without a way to write it, the open app still knows.
    expect(membership.getState()).toEqual(
      can === 'canWrite' ? member('A', true, true) : member('A'),
    );
    [works, device[can]] = [true, true];
    await accessOf(membership).getTicket(signal);
    expect(device.kept).not.toBe(kept);
  });

  describe('when it is in doubt while connected', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('is asked once, as soon as no request can change it', async () => {
      const device = createKept({ codeMayBeOld: true, asking: running() });
      const { membership, client } = device.open(saying(true));
      membership.getState();
      membership.settleDoubt();
      await jest.advanceTimersByTimeAsync(59_000);
      expect(client.getTicket).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1_000);
      expect(membership.getState()).toEqual(member('A'));
      await jest.advanceTimersByTimeAsync(60 * 60_000);
      expect(client.getTicket).toHaveBeenCalledTimes(1);
    });

    it.each([false, undefined])('is not asked again after the answer %s', async (isCurrent) => {
      const { membership, client } = createKept({ codeMayBeOld: true }).open(saying(isCurrent));
      await accessOf(membership).getTicket(signal);
      membership.settleDoubt();
      await jest.advanceTimersByTimeAsync(60 * 60_000);
      expect(client.getTicket).toHaveBeenCalledTimes(1);
      expect(membership.getState()).toEqual(member('A', true, isCurrent === false));
    });

    it('is asked again later and later if there is no answer, until it is stopped', async () => {
      const getTicket = jest.fn(async () => Promise.reject(new Error('No ticket')));
      const { membership } = createKept({ codeMayBeOld: true }).open({ getTicket });
      membership.getState();
      const stop = membership.settleDoubt();
      await jest.advanceTimersByTimeAsync(0);
      expect(getTicket).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(getTicket).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(getTicket).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(getTicket).toHaveBeenCalledTimes(3);
      stop();
      await jest.advanceTimersByTimeAsync(60 * 60_000);
      expect(getTicket).toHaveBeenCalledTimes(3);
    });

    /** A server that never answers, but notes who still waits. */
    function createSilent() {
      const signals: AbortSignal[] = [];
      const getTicket = jest.fn(
        (_token: string, signal: AbortSignal) =>
          new Promise<never>((_resolve, reject) => {
            signals.push(signal);
            signal.addEventListener('abort', () => reject(new Error('Aborted')));
          }),
      );
      const { membership } = createKept({ codeMayBeOld: true }).open({ getTicket });
      membership.getState();
      return { membership, getTicket, signals };
    }

    it('gives up a check when it is stopped, and does not plan another', async () => {
      const { membership, getTicket, signals } = createSilent();
      const stop = membership.settleDoubt();
      await jest.advanceTimersByTimeAsync(1_000);
      expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
      stop();
      expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
      await jest.advanceTimersByTimeAsync(60 * 60_000);
      expect(getTicket).toHaveBeenCalledTimes(1);
    });

    it('waits 30 seconds for the answer, and tries again a minute later', async () => {
      const { membership, signals } = createSilent();
      membership.settleDoubt();
      await jest.advanceTimersByTimeAsync(29_000);
      expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
    });

    it('is not asked again if there are no more tickets today', async () => {
      const getTicket = jest.fn(async () => ({ error: 'daily_limit' }) as const);
      const { membership } = createKept({ codeMayBeOld: true }).open({ getTicket });
      membership.getState();
      membership.settleDoubt();
      await jest.advanceTimersByTimeAsync(60 * 60_000);
      expect(getTicket).toHaveBeenCalledTimes(1);
    });
  });
});

describe('a place without a code', () => {
  const PLACE = { id: 'google', token: 'token-G' };
  const { signal } = new AbortController();
  /** A device that got in with Google. */
  function createPlace(answers?: Partial<SyncClient>) {
    const device = createDevice();
    device.kept = JSON.stringify(PLACE);
    return { device, ...device.open(answers) };
  }
  const stateOf = (membership: MembershipStore) => {
    const state = membership.getState();
    if (state.status !== 'member') throw new Error(`Not a member: ${state.status}`);
    return state;
  };
  const say = (google: 'none' | 'this_device' | 'other_device') =>
    jest.fn(async () => ({ ticket: 'ticket', serverTime: 1, google }));

  it('is in the space like any other, with nothing to check', async () => {
    const { membership, client } = createPlace();
    expect(stateOf(membership)).toMatchObject({ codeMayBeOld: false, codeIsOld: false });
    expect(stateOf(membership)).not.toHaveProperty('code');
    membership.settleDoubt()();
    expect(client.getTicket).not.toHaveBeenCalled();
    await accessOf(membership).getTicket(signal);
    expect(client.getTicket).toHaveBeenCalledWith(PLACE.token, signal, undefined);
    expect(stateOf(membership)).toMatchObject({ codeMayBeOld: false, codeIsOld: false });
    expect(await membership.joinSpace('x')).toEqual({ error: 'already_member' });
    expect(await membership.disconnect()).toEqual({ toldServer: true });
    expect(client.disconnect).toHaveBeenCalledWith(PLACE.token);
  });

  it('gets one when it asks, and keeps it with the same access', async () => {
    const { device, membership } = createPlace();
    const access = accessOf(membership);
    expect(await membership.replaceCode()).toEqual({ code: shown('C') });
    expect(membership.getState()).toEqual(member('C'));
    expect(accessOf(membership)).toBe(access);
    expect(device.open().membership.getState()).toEqual(member('C'));
  });

  it.each(['offline', 'unavailable', 'daily_limit'] as const)(
    'has none, and no doubt, after %s',
    async (error) => {
      const { device, membership } = createPlace({ replaceCode: async () => ({ error }) });
      expect(await membership.replaceCode()).toEqual({ error });
      for (const one of [membership, device.open().membership]) {
        expect(stateOf(one).code).toBeUndefined();
        expect(stateOf(one).codeMayBeOld).toBe(false);
      }
    },
  );

  it('takes a code in doubt for one while an earlier request may still run', async () => {
    const { device, membership } = createPlace({ replaceCode: async () => ({ error: 'offline' }) });
    await membership.replaceCode();
    const { membership: tab, client } = device.open();
    expect(await tab.replaceCode()).toEqual({ error: 'code_in_doubt' });
    expect(tab.getState()).toEqual(member('C', true));
    expect(client.replaceCode).toHaveBeenCalledTimes(1);
  });

  it('hands over a code that it could not keep, and still has none', async () => {
    const { device, membership } = createPlace({
      replaceCode: async () => {
        device.canWrite = false;
        return { code: codeOf('C'), googleRemoved: true };
      },
    });
    expect(await membership.replaceCode()).toEqual({
      error: 'not_saved',
      code: shown('C'),
      googleRemoved: true,
    });
    expect(stateOf(membership)).toMatchObject({ codeMayBeOld: false, google: 'none' });
  });

  it('hands over a first code that it could not keep, also if another request may replace it', async () => {
    const { device, membership } = createPlace({
      replaceCode: async () => {
        device.canWrite = false;
        return { code: codeOf('C') };
      },
    });
    const asking = [{ id: 'other tab', at: Date.now(), isMixed: false }];
    device.kept = JSON.stringify({ ...PLACE, asking });
    expect(await membership.replaceCode()).toMatchObject({
      error: 'not_saved',
      code: shown('C'),
      mayBeOld: true,
    });
    expect(stateOf(membership).code).toBeUndefined();
  });

  it('is not told by the late answer of a place that it left', async () => {
    let answerOld: (google: 'none') => void = () => undefined;
    const getTicket: SyncClient['getTicket'] = (token) =>
      token === PLACE.token
        ? new Promise((resolve) => {
            answerOld = (google) => resolve({ ticket: 'ticket', serverTime: 1, google });
          })
        : say('other_device')();
    const { membership } = createPlace({ getTicket });
    const late = accessOf(membership).getTicket(signal);
    await membership.disconnect();
    await membership.joinSpace('x');
    await accessOf(membership).getTicket(signal);
    answerOld('none');
    await late;
    // Drawn again, for another reason.
    await membership.replaceCode();
    expect(stateOf(membership).google).toBe('other_device');
  });

  it('knows what the last ticket said of Google, with and without a code', async () => {
    const { device, membership } = createPlace({ getTicket: say('this_device') });
    const onChange = jest.fn();
    membership.watch(onChange);
    expect(stateOf(membership).google).toBeUndefined();
    await accessOf(membership).getTicket(signal);
    await accessOf(membership).getTicket(signal);
    expect(stateOf(membership).google).toBe('this_device');
    expect(onChange).toHaveBeenCalledTimes(1);

    const other = device.open({
      getTicket: say('other_device'),
      replaceCode: async () => ({ code: codeOf('D'), googleRemoved: true }),
    }).membership;
    await accessOf(other).getTicket(signal);
    expect(stateOf(other).google).toBe('other_device');
    expect(await other.replaceCode()).toEqual({ code: shown('D'), googleRemoved: true });
    expect(stateOf(other).google).toBe('none');
    // Another place knows nothing of it.
    await other.disconnect();
    await other.joinSpace('x');
    expect(stateOf(other).google).toBeUndefined();
  });

  it('leaves what is kept with a code as the version before wrote it, and reads it', async () => {
    const device = createDevice();
    await device.open().membership.createSpace();
    const { id, ...kept } = JSON.parse(String(device.kept));
    expect(kept).toEqual({ ...A, codeMayBeOld: false, asking: [] });
    const asking = [{ id: 'lost', at: 1, isMixed: false }];
    device.kept = JSON.stringify({ ...B, id, codeMayBeOld: true, asking });
    expect(device.open().membership.getState()).toEqual(member('B', true));
  });

  it('is kept without the field, which the version before can not read, and so leaves alone', async () => {
    const { device, membership } = createPlace({ replaceCode: async () => ({ error: 'offline' }) });
    await membership.replaceCode(); // It is written again.
    expect(JSON.parse(String(device.kept))).toMatchObject(PLACE);
    expect(JSON.parse(String(device.kept))).not.toHaveProperty('code');
  });
});

describe('getting in with Google', () => {
  const PROOF = { grant: 'grant', verifier: 'verifier' };
  const { signal } = new AbortController();

  it('has a place without a code, also after opening the app again', async () => {
    const device = createDevice();
    const { membership, client } = device.open();
    expect(await membership.enterWithGoogle(PROOF, signal)).toEqual({ entered: true });
    expect(client.enterWithGoogle).toHaveBeenCalledWith(PROOF, undefined);
    for (const one of [membership, device.open().membership]) {
      expect(one.getState()).toMatchObject({ status: 'member', codeMayBeOld: false });
      expect(one.getState()).not.toHaveProperty('code');
    }
    expect(JSON.parse(String(device.kept))).toEqual({
      id: idOf(membership),
      token: 'token-G',
      codeMayBeOld: false,
      asking: [],
    });
  });

  it('keeps the code of a space that it creates', async () => {
    const { membership, client } = createDevice().open();
    expect(await membership.createWithGoogle(PROOF)).toEqual({ code: shown('A') });
    expect(client.createWithGoogle).toHaveBeenCalledWith(PROOF);
    expect(membership.getState()).toEqual(member('A'));
  });

  it('changes nothing after a refusal', async () => {
    const device = createDevice();
    const refuse = async () => ({ error: 'account_without_space' }) as const;
    const { membership } = device.open({ enterWithGoogle: refuse });
    expect(await membership.enterWithGoogle(PROOF, signal)).toEqual({
      error: 'account_without_space',
    });
    expect(device.kept).toBeNull();
  });

  it('leaves if nobody waits, or if it can not keep its place', async () => {
    const waiting = new AbortController();
    const device = createDevice();
    const { membership, client } = device.open({
      enterWithGoogle: async () => {
        waiting.abort();
        return { token: 'token-G' };
      },
    });
    expect(await membership.enterWithGoogle(PROOF, waiting.signal)).toEqual({ error: 'cancelled' });
    expect(client.disconnect).toHaveBeenCalledWith('token-G');
    expect(device.kept).toBeNull();

    const full = createDevice();
    const tab = full.open({
      enterWithGoogle: async () => {
        full.canWrite = false;
        return { token: 'token-G' };
      },
    });
    expect(await tab.membership.enterWithGoogle(PROOF, signal)).toEqual({ error: 'storage' });
    expect(tab.client.disconnect).toHaveBeenCalledWith('token-G');
    expect(tab.membership.getState()).toEqual({ status: 'none' });
  });

  /** Another tab gets in first, and then the server says of its token what `ofTheFirst` does. */
  async function enterTwice(ofTheFirst: SyncClient['getTicket']) {
    const device = createDevice();
    const { membership, client } = device.open({
      enterWithGoogle: async () => {
        await device.open().membership.enterWithGoogle(PROOF, signal);
        return { token: 'newest' };
      },
      getTicket: jest.fn(ofTheFirst),
    });
    const answer = await membership.enterWithGoogle(PROOF, signal);
    expect(client.getTicket).toHaveBeenCalledWith('token-G', expect.any(AbortSignal));
    const { token } = JSON.parse(String(device.kept));
    return { answer, token, client };
  }

  it('keeps the newest token of two tabs in the same space, the only one that works', async () => {
    const { answer, token, client } = await enterTwice(async () => ({ error: 'revoked' }));
    expect({ answer, token }).toEqual({ answer: { entered: true }, token: 'newest' });
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  // Only a token that is still good has a limit.
  it.each<TicketAnswer>([{ ticket: 'ticket', serverTime: 1 }, { error: 'daily_limit' }])(
    'gives way to another tab that is in another space: %j',
    async (ofTheFirst) => {
      const { answer, token, client } = await enterTwice(async () => ofTheFirst);
      expect({ answer, token }).toEqual({ answer: { error: 'already_member' }, token: 'token-G' });
      expect(client.disconnect).toHaveBeenCalledWith('newest');
    },
  );

  it('keeps the code that another tab had, in doubt until the server says', async () => {
    const device = createDevice();
    const { membership } = device.open({
      enterWithGoogle: async () => {
        await device.open().membership.createSpace();
        return { token: 'newest' };
      },
      getTicket: async (token) =>
        token === 'newest'
          ? { ticket: 'ticket', serverTime: 1, codeIsCurrent: true }
          : { error: 'revoked' },
    });
    expect(await membership.enterWithGoogle(PROOF, signal)).toEqual({ entered: true });
    expect(membership.getState()).toEqual(member('A', true));
    jest.useFakeTimers();
    const stop = membership.settleDoubt();
    await jest.advanceTimersByTimeAsync(1_000);
    stop();
    jest.useRealTimers();
    expect(membership.getState()).toEqual(member('A'));
    expect(device.kept).toContain('newest');
  });

  it('does not give back a place that another tab needs, although nobody waits here', async () => {
    const controller = new AbortController();
    const device = createDevice();
    const { membership, client } = device.open({
      enterWithGoogle: async () => {
        await device.open().membership.enterWithGoogle(PROOF, signal);
        controller.abort();
        return { token: 'newest' };
      },
      getTicket: async () => ({ error: 'revoked' }),
    });
    expect(await membership.enterWithGoogle(PROOF, controller.signal)).toEqual({
      error: 'cancelled',
    });
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(device.kept).toContain('newest');
  });

  it('gives up no token when it can not know which one works', async () => {
    const { answer, token, client } = await enterTwice(() => Promise.reject(new Error('Offline')));
    expect({ answer, token }).toEqual({ answer: { error: 'already_member' }, token: 'token-G' });
    expect(client.disconnect).not.toHaveBeenCalled();
  });
});
