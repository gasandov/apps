import type { SyncClient } from '../client';
import { createMembershipStore, MEMBERSHIP_KEY, type MembershipStore } from '../membership';

/** Linking a Google account, and moving to its space (the steps are in the spec, S7.2). */

const PROOF = { grant: 'grant', verifier: 'verifier' };
const { signal } = new AbortController();
const codeOf = (number: number) => String(number).padStart(28, 'A');
const OLD = { id: 'before', code: codeOf(0), token: 'old', codeMayBeOld: false, asking: [] };

type Answer<
  Name extends 'disconnect' | 'enterWithGoogle' | 'linkGoogle' | 'getTicket' | 'replaceCode',
> = Awaited<ReturnType<SyncClient[Name]>>;

/** What the server knows of one device: which token opens which space, and the code of each. */
function createServer() {
  const places = new Map([['old', 'home']]);
  const codes = new Map([
    ['home', codeOf(0)],
    ['account', codeOf(1)],
  ]);
  /** Which token took the place of each one. */
  const replacedBy = new Map<string, string>();
  let made = 1;
  return {
    places,
    codes,
    replacedBy,
    /** As in the API: the device has one place in each space, and the one that it leaves stays good. */
    enter(leaving?: string): Answer<'enterWithGoogle'> {
      if (leaving !== undefined && places.get(leaving) === 'account') {
        return { error: 'already_here' };
      }
      const token = `new-${++made}`;
      places.forEach((space, old) => {
        if (space === 'account') {
          places.delete(old);
          replacedBy.set(old, token);
        }
      });
      places.set(token, 'account');
      return { token };
    },
    ticket(token: string, code?: string): Answer<'getTicket'> {
      const space = places.get(token);
      return space === undefined
        ? { error: 'revoked' }
        : { ticket: 't', serverTime: 1, codeIsCurrent: codes.get(space) === code };
    },
    replaceCode(token: string): Answer<'replaceCode'> {
      const space = places.get(token);
      if (space === undefined) {
        return { error: 'revoked' };
      }
      codes.set(space, codeOf(++made));
      return { code: codeOf(made) };
    },
  };
}

function createDevice(kept: object | null = OLD) {
  const server = createServer();
  const tabs = new Set<() => void>();
  const device = {
    server,
    kept: kept && JSON.stringify(kept),
    marks: new Map<string, string>(),
    canWrite: true,
    /** Opens the app, or one more tab. */
    open() {
      const client = {
        createSpace: jest.fn(async () => ({ error: 'offline' }) as const),
        joinSpace: jest.fn(async () => ({ error: 'offline' }) as const),
        createWithGoogle: jest.fn(async () => ({ error: 'offline' }) as const),
        deleteSpace: jest.fn(async () => ({ done: true }) as const),
        hasGoogle: async () => true,
        replaceCode: jest.fn(async (token: string) => server.replaceCode(token)),
        enterWithGoogle: jest.fn(async (_proof: object, leaving?: string) => server.enter(leaving)),
        linkGoogle: jest.fn(async (_token: string): Promise<Answer<'linkGoogle'>> => ({
          done: true,
        })),
        unlinkGoogle: jest.fn(async (_token: string): Promise<Answer<'linkGoogle'>> => ({
          done: true,
        })),
        disconnect: jest.fn(async (token: string): Promise<Answer<'disconnect'>> => {
          server.places.delete(token);
          return { done: true };
        }),
        getTicket: jest.fn(async (token: string, _until: AbortSignal, code?: string) =>
          server.ticket(token, code),
        ),
      };
      const write = (text: string | null) => {
        if (!device.canWrite) throw new Error('Full');
        device.kept = text;
        tabs.forEach((tell) => tell !== tellOwn && tell());
      };
      const membership = createMembershipStore({
        client,
        storage: {
          getItem: () => device.kept,
          setItem: (key, text) => (key === MEMBERSHIP_KEY ? write(text) : undefined),
          removeItem: async () => write(null),
          watch: () => () => undefined,
        },
        marks: {
          getItem: (key) => device.marks.get(key) ?? null,
          setItem: (key, text) => void device.marks.set(key, text),
        },
        newId: () => `id-${++ids}`,
      });
      const tellOwn = () => membership.refresh();
      tabs.add(tellOwn);
      membership.getState();
      return { membership, client, close: () => void tabs.delete(tellOwn) };
    },
  };
  return device;
}
let ids = 0;

const keptBy = (device: Readonly<{ kept: string | null }>) => JSON.parse(String(device.kept));
function placeOf(membership: MembershipStore) {
  const state = membership.getState();
  if (state.status !== 'member') throw new Error(`Not a member: ${state.status}`);
  return state;
}
/** Goes as far as a move that hasn't had its first sync. */
async function startMove() {
  const device = createDevice();
  const tab = device.open();
  expect(await tab.membership.moveWithGoogle(PROOF, 'before', signal)).toEqual({ entered: true });
  return { device, ...tab, place: placeOf(tab.membership) };
}

describe('moving', () => {
  it('keeps both places until the first sync is done, and then only the new one', async () => {
    const { device, membership, client, place } = await startMove();
    expect(client.enterWithGoogle).toHaveBeenCalledWith(PROOF, 'old');
    expect(place).toMatchObject({ isMoving: true });
    expect(place).not.toHaveProperty('code');
    expect(keptBy(device)).toMatchObject({ token: 'new-2', previous: OLD });
    await place.access.getTicket(signal);
    expect(client.getTicket).toHaveBeenLastCalledWith('new-2', signal, undefined);

    membership.finishMove(place.id);
    expect(keptBy(device)).toHaveProperty('previous');
    place.access.markFirstSyncDone();
    membership.finishMove('another');
    expect(keptBy(device)).toHaveProperty('previous');
    membership.finishMove(place.id);
    expect(keptBy(device)).not.toHaveProperty('previous');
    expect(client.disconnect.mock.calls).toEqual([['old', true]]);
    expect(placeOf(membership).isMoving).toBeUndefined();
    expect(placeOf(membership).access).toBe(place.access); // The same connection goes on.
    membership.finishMove(place.id);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('goes back to the place that it had, which counts as joining again', async () => {
    const { device, membership, client, place } = await startMove();
    place.access.markFirstSyncDone();
    expect(await membership.goBack('another')).toEqual({ error: 'not_member' });
    expect(await membership.goBack(place.id)).toEqual({});
    const { id, ...back } = keptBy(device);
    expect({ ...back, id: 'before' }).toEqual(OLD);
    expect([place.id, 'before']).not.toContain(id);
    expect(placeOf(membership).access.firstSyncDone()).toBe(false);
    expect(client.disconnect.mock.calls).toEqual([['new-2']]);
    expect(await membership.goBack(id)).toEqual({ error: 'not_member' });
  });

  it.each<[string, () => Promise<Answer<'getTicket'>>]>([
    ['works', async () => ({ ticket: 't', serverTime: 1 })],
    ['has no tickets left', async () => ({ error: 'daily_limit' })],
    ['can not be asked', () => Promise.reject(new Error('Offline'))],
  ])('goes back when the old place %s', async (_name, ask) => {
    const { device, membership, client, place } = await startMove();
    client.getTicket.mockImplementation(ask);
    expect(await membership.goBack(place.id)).toEqual({});
    expect(client.getTicket).toHaveBeenCalledWith('old', expect.anything());
    expect(keptBy(device).token).toBe('old');
  });

  it('does not give up a good place for one that no longer works', async () => {
    const { device, membership, client, place } = await startMove();
    device.server.places.delete('old'); // Its code was replaced, or the space deleted.
    device.canWrite = false;
    expect(await membership.goBack(place.id)).toEqual({ error: 'storage' });
    device.canWrite = true;
    expect(await membership.goBack(place.id)).toEqual({ error: 'old_place_gone' });
    expect(keptBy(device)).toMatchObject({ id: place.id, token: 'new-2' });
    expect(placeOf(membership).isMoving).toBeUndefined(); // So the card offers the rest again.
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('does not end the move while it is going back', async () => {
    const { device, membership, client, place } = await startMove();
    let answer: (value: Answer<'getTicket'>) => void = () => undefined;
    client.getTicket.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const going = membership.goBack(place.id);
    place.access.markFirstSyncDone();
    membership.finishMove(place.id);
    expect(keptBy(device)).toHaveProperty('previous');
    answer({ ticket: 't', serverTime: 1 });
    expect(await going).toEqual({});
    expect(keptBy(device).token).toBe('old');
  });

  it('stays where another tab took it while the old place was asked about', async () => {
    const { device, membership, client, place } = await startMove();
    place.access.markFirstSyncDone();
    client.getTicket.mockImplementation(async () => {
      device.open().membership.finishMove(place.id);
      return { ticket: 't', serverTime: 1 };
    });
    expect(await membership.goBack(place.id)).toEqual({ error: 'not_member' });
    expect(keptBy(device)).toMatchObject({ token: 'new-2' });
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('does not go back from another move that a tab began while the old place was asked about', async () => {
    const { device, membership, client, place } = await startMove();
    client.getTicket.mockImplementationOnce(async () => {
      const other = device.open().membership;
      await other.goBack(place.id);
      await other.moveWithGoogle(PROOF, placeOf(other).id, signal);
      return { ticket: 't', serverTime: 1 };
    });
    expect(await membership.goBack(place.id)).toEqual({ error: 'not_member' });
    // Its new place and its own way back are as that tab left them.
    expect(keptBy(device)).toMatchObject({ token: 'new-3', previous: { token: 'old' } });
    expect(device.server.places.has('new-3')).toBe(true);
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  describe('telling the others', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    async function finishWith(...answers: readonly ('offline' | 'unavailable' | 'revoked')[]) {
      const { membership, client, place } = await startMove();
      for (const error of answers) client.disconnect.mockResolvedValueOnce({ error });
      place.access.markFirstSyncDone();
      membership.finishMove(place.id);
      await jest.advanceTimersByTimeAsync(3_600_000);
      expect(client.disconnect.mock.calls.every(([token]) => token === 'old')).toBe(true);
      return client.disconnect.mock.calls.length;
    }

    it('tries again after a failure, a few times', async () => {
      expect(await finishWith()).toBe(1);
      expect(await finishWith('offline', 'unavailable')).toBe(3);
      expect(await finishWith(...Array.from({ length: 9 }, () => 'offline' as const))).toBe(5);
    });

    it('does not when it was done, although the answer was lost', async () => {
      expect(await finishWith('offline', 'revoked')).toBe(2);
    });
  });

  it('stays where it was when it can not write, at any step', async () => {
    const { device, membership, client, place } = await startMove();
    place.access.markFirstSyncDone();
    device.canWrite = false;
    membership.finishMove(place.id);
    expect(await membership.goBack(place.id)).toEqual({ error: 'storage' });
    expect(client.disconnect).not.toHaveBeenCalled();
    device.canWrite = true;
    membership.finishMove(place.id);
    expect(keptBy(device)).not.toHaveProperty('previous');

    const full = createDevice();
    const tab = full.open();
    full.canWrite = false;
    expect(await tab.membership.moveWithGoogle(PROOF, 'before', signal)).toEqual({
      error: 'storage',
    });
    expect(keptBy(full)).toEqual(OLD);
    expect([...full.server.places.keys()]).toEqual(['old']);
  });

  it.each(['account_without_space', 'invalid_grant', 'offline', 'bot_check'] as const)(
    'changes nothing after %s',
    async (error) => {
      const device = createDevice();
      const { membership, client } = device.open();
      client.enterWithGoogle.mockResolvedValue({ error });
      expect(await membership.moveWithGoogle(PROOF, 'before', signal)).toEqual({ error });
      expect(keptBy(device)).toEqual(OLD);
    },
  );

  it('gives the new place back if nobody waits for it', async () => {
    const device = createDevice();
    const { membership } = device.open();
    const controller = new AbortController();
    const moving = membership.moveWithGoogle(PROOF, 'before', controller.signal);
    controller.abort();
    expect(await moving).toEqual({ error: 'cancelled' });
    expect(keptBy(device)).toEqual(OLD);
    expect([...device.server.places.keys()]).toEqual(['old']);
  });

  it('only moves the place that the person was asked about, one at a time', async () => {
    const { membership, client, place } = await startMove();
    const move = (id: string) => membership.moveWithGoogle(PROOF, id, signal);
    expect(await move('before')).toEqual({ error: 'not_member' });
    expect(await move(place.id)).toEqual({ error: 'busy' });
    expect(await membership.linkGoogle(PROOF, place.id)).toEqual({ error: 'busy' });
    expect(client.enterWithGoogle).toHaveBeenCalledTimes(1);
    expect(await createDevice(null).open().membership.moveWithGoogle(PROOF, 'x', signal)).toEqual({
      error: 'not_member',
    });
  });

  it('has nowhere to go if the account opens this same space by now', async () => {
    const { membership, client } = createDevice().open();
    client.enterWithGoogle.mockResolvedValue({ error: 'already_here' });
    expect(await membership.moveWithGoogle(PROOF, 'before', signal)).toEqual({ linked: true });
    expect(client.linkGoogle).toHaveBeenCalledWith('old', PROOF);
  });

  it('keeps a new code of the space that it leaves', async () => {
    const device = createDevice();
    const { membership, client } = device.open();
    client.enterWithGoogle.mockImplementation(async () => {
      device.kept = JSON.stringify({ ...OLD, code: codeOf(5) }); // Another tab asked for it.
      return device.server.enter('old');
    });
    await membership.moveWithGoogle(PROOF, 'before', signal);
    expect(keptBy(device).previous.code).toBe(codeOf(5));
  });

  it('forgets both places, on the server too, when it leaves', async () => {
    const { device, membership } = await startMove();
    await membership.disconnect();
    expect(device.kept).toBeNull();
    expect(device.server.places.size).toBe(0);
  });

  it('deletes nothing in the cloud while it moves', async () => {
    const { membership, client, place } = await startMove();
    place.access.markFirstSyncDone();
    expect(await membership.deleteCloudData(place.id)).toEqual({ error: 'first_sync' });
    expect(client.deleteSpace).not.toHaveBeenCalled();
  });

  it('takes a previous place that it can not read for none', () => {
    const device = createDevice({ ...OLD, previous: { token: 5 } });
    expect(placeOf(device.open().membership).isMoving).toBeUndefined();
  });

  it.each(['joined', 'left'])('gives way to another tab that %s meanwhile', async (how) => {
    const device = createDevice();
    const { membership, client } = device.open();
    const other = { ...OLD, id: 'other', token: 'other' };
    device.server.places.set('other', 'elsewhere');
    client.enterWithGoogle.mockImplementation(async () => {
      device.kept = how === 'left' ? null : JSON.stringify(other);
      return device.server.enter('old');
    });
    expect(await membership.moveWithGoogle(PROOF, 'before', signal)).toEqual({
      error: how === 'left' ? 'not_member' : 'already_member',
    });
    expect(device.kept).toBe(how === 'left' ? null : JSON.stringify(other));
    expect([...device.server.places.keys()]).toEqual(['old', 'other']);
  });

  it('keeps the way back of another tab that moved first, and the token that works', async () => {
    const device = createDevice();
    const { membership, client } = device.open();
    client.enterWithGoogle.mockImplementation(async (_proof, leaving) => {
      await device.open().membership.moveWithGoogle(PROOF, 'before', signal);
      return device.server.enter(leaving);
    });
    expect(await membership.moveWithGoogle(PROOF, 'before', signal)).toEqual({ entered: true });
    expect(keptBy(device).previous).toEqual(OLD);
    expect([...device.server.places.keys()]).toEqual(['old', keptBy(device).token]);
  });
});

/** Closing the page at each step: what the next start finds, with only what is stored. */
describe('a start in the middle of a move', () => {
  it('before the answer comes: the old place', async () => {
    const device = createDevice();
    const { membership, client, close } = device.open();
    client.enterWithGoogle.mockImplementation((_proof, leaving) => {
      device.server.enter(leaving); // Done there, and nobody is here to know.
      return new Promise(() => undefined);
    });
    void membership.moveWithGoogle(PROOF, 'before', signal);
    close();
    const next = device.open().membership;
    expect(placeOf(next).id).toBe('before');
    expect(placeOf(next).isMoving).toBeUndefined();
    expect(device.server.places.has('old')).toBe(true);
    // Moving again takes the place of what was left there.
    await next.moveWithGoogle(PROOF, 'before', signal);
    expect([...device.server.places]).toEqual([
      ['old', 'home'],
      [keptBy(device).token, 'account'],
    ]);
  });

  it('before the first sync ends: the new place, which can go back or go on', async () => {
    const { device, place } = await startMove();
    const next = device.open().membership;
    expect(placeOf(next)).toMatchObject({ id: place.id, isMoving: true });
    expect(placeOf(next).access.firstSyncDone()).toBe(false);
    next.finishMove(place.id);
    expect(keptBy(device).previous).toEqual(OLD);
  });

  it('between the first sync and the end: it ends', async () => {
    const { device, place } = await startMove();
    place.access.markFirstSyncDone();
    const next = device.open();
    expect(placeOf(next.membership).access.firstSyncDone()).toBe(true);
    next.membership.finishMove(place.id);
    expect(keptBy(device)).not.toHaveProperty('previous');
    expect(next.client.disconnect).toHaveBeenCalledWith('old', true);
  });

  it('after the end: the new place, and maybe an entry that nobody uses', async () => {
    const { device, client, membership, place } = await startMove();
    client.disconnect.mockImplementation(() => new Promise(() => undefined));
    place.access.markFirstSyncDone();
    membership.finishMove(place.id);
    expect(placeOf(device.open().membership).id).toBe(place.id);
    expect(device.server.places.has('old')).toBe(true);
  });
});

it('writes the new place where an older version looks for it, so that it is never none', async () => {
  const { device } = await startMove();
  expect(keptBy(device)).toMatchObject({ id: expect.any(String), token: 'new-2' });
});

describe('linking', () => {
  it('lets the account in, and knows it at once', async () => {
    const { membership, client } = createDevice().open();
    client.getTicket.mockResolvedValue({
      ticket: 't',
      serverTime: 9,
      google: 'none',
      spaceMovedAt: 5,
    });
    await placeOf(membership).access.getTicket(signal);
    expect(placeOf(membership)).toMatchObject({ google: 'none', spaceMovedAt: 5 });
    expect(await membership.linkGoogle(PROOF, 'before')).toEqual({ linked: true });
    expect(client.linkGoogle).toHaveBeenCalledWith('old', PROOF);
    expect(placeOf(membership)).toMatchObject({ google: 'this_device', spaceMovedAt: undefined });
    expect(await membership.unlinkGoogle('before')).toEqual({});
    expect(placeOf(membership)).toMatchObject({ google: 'none' });
  });

  it('is not undone by a ticket that was asked for before', async () => {
    const { membership, client } = createDevice().open();
    let answer: (value: Answer<'getTicket'>) => void = () => undefined;
    client.getTicket.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const ticket = placeOf(membership).access.getTicket(signal);
    await membership.linkGoogle(PROOF, 'before');
    answer({ ticket: 't', serverTime: 1, google: 'none' });
    await ticket;
    expect(placeOf(membership)).toMatchObject({ google: 'this_device' });
  });

  it.each(['offline', 'unavailable', 'invalid_grant'] as const)(
    'finds out whether it was done after %s',
    async (error) => {
      const { membership, client } = createDevice().open();
      const link = () => membership.linkGoogle(PROOF, 'before');
      client.linkGoogle.mockResolvedValue({ error });
      expect(await link()).toEqual({ error });
      client.getTicket.mockRejectedValueOnce(new Error('Offline'));
      expect(await link()).toEqual({ error });
      client.getTicket.mockResolvedValue({ ticket: 't', serverTime: 1, google: 'other_device' });
      expect(await link()).toEqual({ error });
      client.getTicket.mockResolvedValue({ ticket: 't', serverTime: 1, google: 'this_device' });
      expect(await link()).toEqual({ linked: true });
      expect(placeOf(membership)).toMatchObject({ google: 'this_device' });
    },
  );

  it('changes nothing when refused, or for another place', async () => {
    const { membership, client } = createDevice().open();
    client.linkGoogle.mockResolvedValue({ error: 'account_has_space' });
    expect(await membership.linkGoogle(PROOF, 'before')).toEqual({ error: 'account_has_space' });
    client.unlinkGoogle.mockResolvedValue({ error: 'offline' });
    expect(await membership.unlinkGoogle('before')).toEqual({ error: 'offline' });
    expect(await membership.linkGoogle(PROOF, 'x')).toEqual({ error: 'not_member' });
    expect(await membership.unlinkGoogle('x')).toEqual({ error: 'not_member' });
    expect(placeOf(membership).google).toBeUndefined();
    expect(client.getTicket).not.toHaveBeenCalled();
  });
});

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

/**
 * Up to three tabs that move, go back, end the move, ask for a new code and close, with a server that is
 * slow. At every moment the device keeps a place that works, or another tab's entry has just taken it
 * and that tab doesn't know yet. With `isHard`, answers get lost, people cancel and the storage fails:
 * then that tab may never know, and the card says that the device is out.
 */
async function runOrder(seed: number, isHard: boolean) {
  const random = createRandom(seed);
  const under = (limit: number) => Math.floor(random() * limit);
  const device = createDevice();
  const { server } = device;
  let isCalm = !isHard;
  const offline = () => ({ error: 'offline' }) as const;

  function openTab() {
    const tab = device.open();
    let isOpen = true;
    const pause = () => new Promise((resolve) => setTimeout(resolve, under(3_000)));
    async function slowly<Reply>(run: () => Reply, lost: () => Reply): Promise<Reply> {
      await pause();
      const answer = run();
      const isLost = !isCalm && random() < 0.2;
      await pause();
      return isOpen ? (isLost ? lost() : answer) : new Promise(() => undefined);
    }
    tab.client.enterWithGoogle.mockImplementation((_proof, leaving) =>
      slowly(() => server.enter(leaving), offline),
    );
    tab.client.replaceCode.mockImplementation((token) =>
      slowly(() => server.replaceCode(token), offline),
    );
    tab.client.getTicket.mockImplementation((token, _until, code) =>
      slowly(
        () => server.ticket(token, code),
        () => {
          throw new Error('Lost');
        },
      ),
    );
    return {
      ...tab,
      close() {
        isOpen = false;
        tab.close();
      },
    };
  }

  /** A first sync, which only a token that works can end. */
  function sync({ membership }: ReturnType<typeof openTab>) {
    const { id, access } = placeOf(membership);
    if (server.places.has(keptBy(device).token)) {
      access.markFirstSyncDone();
      membership.finishMove(id);
    }
  }

  function check(step: number) {
    const { previous, ...now } = keptBy(device);
    const isTaken = server.replacedBy.has(now.token) && (step < 30 || isHard);
    const works = isTaken || [now, previous].some((place) => server.places.has(place?.token));
    expect({ seed, step, works }).toEqual({ seed, step, works: true });
    for (const { token, code, codeMayBeOld } of [now, previous ?? {}]) {
      const space = server.places.get(token);
      if (space !== undefined && code !== undefined && !codeMayBeOld) {
        expect({ seed, step, code }).toEqual({ seed, step, code: server.codes.get(space) });
      }
    }
  }

  const tabs = Array.from({ length: 1 + under(3) }, openTab);
  for (let step = 0; step < 30; step++) {
    const index = under(tabs.length);
    const { membership, close } = tabs[index];
    const { id } = placeOf(membership);
    switch (under(7)) {
      case 0:
      case 1: {
        const controller = new AbortController();
        void membership.moveWithGoogle(PROOF, id, controller.signal);
        if (isHard && under(4) === 0) setTimeout(() => controller.abort(), under(5_000));
        break;
      }
      case 2:
        void membership.goBack(id);
        break;
      case 3:
        sync(tabs[index]);
        break;
      case 4:
        close();
        tabs[index] = openTab();
        break;
      case 5:
        device.canWrite = !isHard || !device.canWrite;
        break;
      case 6:
        void membership.replaceCode();
        break;
    }
    for (let seconds = under(4); seconds >= 0; seconds--) {
      check(step);
      await jest.advanceTimersByTimeAsync(1_000);
    }
  }
  device.canWrite = isCalm = true;
  await jest.advanceTimersByTimeAsync(120_000);
  check(30);
  const [{ membership }] = tabs;
  if (!server.places.has(keptBy(device).token) && keptBy(device).previous !== undefined) {
    const going = membership.goBack(placeOf(membership).id);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await going).toEqual({});
    expect(server.places.has(keptBy(device).token)).toBe(true);
  }
  sync(tabs[0]);
  await jest.advanceTimersByTimeAsync(10_000);
  check(31);
  tabs.forEach((tab) => tab.close());
}

it('always has a place that works, and no code for a good one that is not, in any order', async () => {
  jest.useFakeTimers();
  for (let seed = 1; seed <= 300; seed++) {
    await runOrder(seed, seed % 2 === 0);
    jest.clearAllTimers();
  }
  jest.useRealTimers();
});
