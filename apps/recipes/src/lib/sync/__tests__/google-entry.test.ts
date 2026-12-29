import type { GoogleProof } from '../client';
import { createGoogleEntry, type GoogleEntryState, LEAVE_LIMIT_MS } from '../google-entry';
import type { SignInResult } from '../google-sign-in';
import type { EntryAnswer, LinkAnswer, MembershipAnswer } from '../membership';

const PROOF: GoogleProof = { grant: 'grant', verifier: 'verifier' };
const CAME_BACK = { kind: 'google', grant: 'grant' } as const;
const GONE = 'https://api.test/auth/start';

function setUp() {
  const device: {
    isOnline: boolean;
    ended?: SignInResult;
    onReturn?: () => void;
    hasLostCode: boolean;
  } = {
    isOnline: true,
    hasLostCode: false,
    ended: { proof: PROOF },
  };
  const enterWithGoogle = jest.fn(
    async (_proof: GoogleProof, _signal: AbortSignal): Promise<EntryAnswer> => ({ entered: true }),
  );
  const createWithGoogle = jest.fn(async (_proof: GoogleProof): Promise<MembershipAnswer> => ({
    code: 'CODE',
  }));
  const linkGoogle = jest.fn(async (_proof: GoogleProof, _id: string): Promise<LinkAnswer> => ({
    linked: true,
  }));
  const moveWithGoogle = jest.fn(
    async (_proof: GoogleProof, _id: string, _signal: AbortSignal): Promise<EntryAnswer> => ({
      entered: true,
    }),
  );
  const signIn = {
    begin: jest.fn(async (_place?: string) => GONE),
    end: jest.fn(() => device.ended),
    noteLostCode: () => void (device.hasLostCode = true),
    takeLostCode() {
      const { hasLostCode } = device;
      device.hasLostCode = false;
      return hasLostCode;
    },
  };
  const goTo = jest.fn((_address: string, onReturn: () => void) => {
    device.onReturn = onReturn;
  });
  const stay = jest.fn();
  const entry = createGoogleEntry({
    membership: { enterWithGoogle, createWithGoogle, linkGoogle, moveWithGoogle },
    signIn,
    isOnline: () => device.isOnline,
    goTo,
    stay,
  });
  const seen: GoogleEntryState['status'][] = [];
  entry.watch(() => seen.push(entry.getState().status));
  return {
    entry,
    device,
    enterWithGoogle,
    createWithGoogle,
    linkGoogle,
    moveWithGoogle,
    signIn,
    goTo,
    stay,
    seen,
  };
}
const isSaved = async () => true;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('leaving for Google', () => {
  it('goes only once everything is saved', async () => {
    const { entry, goTo } = setUp();
    let end: (isDone: boolean) => void = () => undefined;
    const leaving = entry.leave(() => new Promise((resolve) => (end = resolve)));
    await jest.advanceTimersByTimeAsync(0);
    expect(entry.getState()).toEqual({ status: 'leaving' });
    expect(goTo).not.toHaveBeenCalled();
    end(true);
    await leaving;
    expect(goTo).toHaveBeenCalledWith(GONE, expect.any(Function));
  });

  it('stays if something is not saved', async () => {
    const { entry, goTo, signIn } = setUp();
    await entry.leave(async () => false);
    expect(goTo).not.toHaveBeenCalled();
    expect(signIn.end).toHaveBeenCalled();
    expect(entry.getState()).toEqual({ status: 'notLeft', reason: 'notSaved' });
  });

  it('stays without a network, or if the browser keeps nothing', async () => {
    const { entry, device, goTo, signIn } = setUp();
    device.isOnline = false;
    await entry.leave(isSaved);
    expect(signIn.begin).not.toHaveBeenCalled();
    expect(entry.getState()).toEqual({ status: 'notLeft', reason: 'not_asked' });
    device.isOnline = true;
    signIn.begin.mockRejectedValueOnce(new Error('Blocked'));
    await entry.leave(isSaved);
    expect(entry.getState()).toEqual({ status: 'notLeft', reason: 'storage' });
    expect(goTo).not.toHaveBeenCalled();
  });

  it('stays if the person closes the dialog meanwhile', async () => {
    const { entry, goTo } = setUp();
    await entry.leave(async () => {
      entry.cancel();
      return true;
    });
    expect(goTo).not.toHaveBeenCalled();
    expect(entry.getState()).toEqual({ status: 'idle' });
  });

  it('can go again if the page never left, and says so if the browser brought it back', async () => {
    const { entry, device } = setUp();
    await entry.leave(isSaved);
    jest.advanceTimersByTime(LEAVE_LIMIT_MS);
    expect(entry.getState()).toEqual({ status: 'idle' });
    device.onReturn?.();
    expect(entry.getState()).toEqual({ status: 'idle' });
    await entry.leave(isSaved);
    device.onReturn?.();
    expect(entry.getState()).toEqual({ status: 'idle', problem: 'noAnswer' });
  });

  it.each(['the person cancels', 'it takes too long'])(
    'does not leave later, once %s',
    async (why) => {
      const { entry, signIn, stay } = setUp();
      await entry.leave(isSaved);
      expect(stay).not.toHaveBeenCalled();
      if (why === 'it takes too long') {
        jest.advanceTimersByTime(LEAVE_LIMIT_MS);
      } else {
        entry.cancel();
      }
      expect(stay).toHaveBeenCalledTimes(1);
      expect(signIn.end).toHaveBeenCalledTimes(1);
      expect(entry.getState()).toEqual({ status: 'idle' });
      entry.cancel();
      expect(stay).toHaveBeenCalledTimes(1);
    },
  );

  it('forgets a secret that was made after the person cancelled', async () => {
    const { entry, signIn, goTo } = setUp();
    let begin: (address: string) => void = () => undefined;
    signIn.begin.mockReturnValueOnce(new Promise((resolve) => (begin = resolve)));
    const leaving = entry.leave(isSaved);
    entry.cancel();
    signIn.end.mockClear();
    begin(GONE);
    await leaving;
    expect(signIn.end).toHaveBeenCalledTimes(1);
    expect(goTo).not.toHaveBeenCalled();
  });

  it('goes once for two presses', async () => {
    const { entry, goTo } = setUp();
    await Promise.all([entry.leave(isSaved), entry.leave(isSaved)]);
    expect(goTo).toHaveBeenCalledTimes(1);
  });
});

describe('coming back', () => {
  it('gets in by itself', async () => {
    const { entry, enterWithGoogle, seen } = setUp();
    await entry.arrive(CAME_BACK);
    expect(enterWithGoogle).toHaveBeenCalledWith(PROOF, expect.any(AbortSignal));
    expect(seen).toEqual(['entering', 'entered']);
  });

  it('asks for nothing when Google brought nothing', async () => {
    const { entry, device, enterWithGoogle } = setUp();
    device.ended = { problem: 'cancelled' };
    await entry.arrive({ kind: 'googleError', error: 'cancelled' });
    expect(entry.getState()).toEqual({ status: 'idle', problem: 'cancelled' });
    await entry.retry();
    await entry.create();
    expect(enterWithGoogle).not.toHaveBeenCalled();
    entry.reset();
    expect(entry.getState()).toEqual({ status: 'idle' });
  });

  it('is noted without an answer, but not while one waits to be read', () => {
    const { entry, device, signIn } = setUp();
    device.ended = { problem: 'noAnswer' };
    Object.assign(window, { syncLinkText: '#google=x' });
    entry.noteReturn();
    expect(signIn.end).not.toHaveBeenCalled();
    delete window.syncLinkText;
    entry.noteReturn();
    expect(entry.getState()).toEqual({ status: 'idle', problem: 'noAnswer' });
    device.ended = undefined;
    entry.reset();
    entry.noteReturn();
    expect(entry.getState()).toEqual({ status: 'idle' });
  });

  it('asks before creating a space, and creates it with the same sign-in', async () => {
    const { entry, enterWithGoogle, createWithGoogle } = setUp();
    enterWithGoogle.mockResolvedValue({ error: 'account_without_space' });
    await entry.arrive(CAME_BACK);
    expect(entry.getState()).toEqual({ status: 'asking' });
    expect(createWithGoogle).not.toHaveBeenCalled();
    await Promise.all([entry.create(), entry.create()]);
    expect(createWithGoogle).toHaveBeenCalledTimes(1);
    expect(createWithGoogle).toHaveBeenCalledWith(PROOF);
    expect(entry.getState()).toEqual({ status: 'created', code: 'CODE', isSaved: true });
  });

  it('hands over a code that this device could not keep', async () => {
    const { entry, createWithGoogle } = setUp();
    createWithGoogle.mockResolvedValue({ error: 'not_saved', code: 'CODE' });
    await entry.arrive(CAME_BACK);
    await entry.arrive(CAME_BACK);
    await entry.create();
    expect(entry.getState().status).toBe('entered'); // That sign-in was spent on entering.
    const other = setUp();
    other.enterWithGoogle.mockResolvedValue({ error: 'account_without_space' });
    other.createWithGoogle.mockResolvedValue({ error: 'not_saved', code: 'CODE' });
    await other.entry.arrive(CAME_BACK);
    await other.entry.create();
    expect(other.entry.getState()).toEqual({ status: 'created', code: 'CODE', isSaved: false });
  });

  it('gets in if another device created the space meanwhile', async () => {
    const { entry, enterWithGoogle, createWithGoogle } = setUp();
    enterWithGoogle.mockResolvedValueOnce({ error: 'account_without_space' });
    createWithGoogle.mockResolvedValue({ error: 'account_has_space' });
    await entry.arrive(CAME_BACK);
    await entry.create();
    expect(entry.getState()).toEqual({ status: 'entered' });
  });

  it.each(['offline', 'unavailable', 'bot_check', 'storage', 'busy'] as const)(
    'asks the same again after %s',
    async (error) => {
      const { entry, enterWithGoogle, createWithGoogle } = setUp();
      enterWithGoogle.mockResolvedValueOnce({ error });
      await entry.arrive(CAME_BACK);
      expect(entry.getState()).toEqual({ status: 'failed', error, retry: 'enter' });
      enterWithGoogle.mockResolvedValueOnce({ error: 'account_without_space' });
      await entry.retry();
      createWithGoogle.mockResolvedValueOnce({ error });
      await entry.create();
      expect(entry.getState()).toEqual({ status: 'failed', error, retry: 'create' });
      await entry.retry();
      expect(entry.getState().status).toBe('created');
    },
  );

  it.each(['invalid_grant', 'daily_limit', 'already_member'] as const)(
    'has nothing to ask again after %s',
    async (error) => {
      const { entry, enterWithGoogle } = setUp();
      enterWithGoogle.mockResolvedValueOnce({ error });
      await entry.arrive(CAME_BACK);
      expect(entry.getState()).toEqual({ status: 'failed', error });
      await entry.retry();
      expect(enterWithGoogle).toHaveBeenCalledTimes(1);
    },
  );
});

describe('closing the dialog', () => {
  it('cancels getting in, and forgets the sign-in', async () => {
    const { entry, enterWithGoogle } = setUp();
    let signal: AbortSignal | undefined;
    let answer: (value: EntryAnswer) => void = () => undefined;
    enterWithGoogle.mockImplementation((_proof, given) => {
      signal = given;
      return new Promise((resolve) => (answer = resolve));
    });
    const arriving = entry.arrive(CAME_BACK);
    entry.cancel();
    expect(signal?.aborted).toBe(true);
    answer({ error: 'cancelled' });
    await arriving;
    expect(entry.getState()).toEqual({ status: 'idle' });
    await entry.create();
    expect(entry.getState()).toEqual({ status: 'idle' });
  });

  it('does not stop a creation, whose code must be seen', async () => {
    const { entry, enterWithGoogle } = setUp();
    enterWithGoogle.mockResolvedValue({ error: 'account_without_space' });
    await entry.arrive(CAME_BACK);
    const creating = entry.create();
    entry.cancel();
    entry.reset();
    expect(entry.getState()).toEqual({ status: 'creating' });
    await creating;
    expect(entry.getState()).toMatchObject({ status: 'created', code: 'CODE' });
  });
});

describe('on a device that is in a space', () => {
  function setUpMember() {
    const all = setUp();
    all.device.ended = { proof: PROOF, place: 'here' };
    return all;
  }

  it('notes the place that it leaves from', async () => {
    const { entry, signIn } = setUp();
    await entry.leave(isSaved, 'here');
    expect(signIn.begin).toHaveBeenCalledWith('here');
  });

  it('lets the account in, without joining anything', async () => {
    const { entry, linkGoogle, enterWithGoogle, moveWithGoogle, seen } = setUpMember();
    await entry.arrive(CAME_BACK);
    expect(linkGoogle).toHaveBeenCalledWith(PROOF, 'here');
    expect(seen).toEqual(['linking', 'linked']);
    expect(enterWithGoogle).not.toHaveBeenCalled();
    expect(moveWithGoogle).not.toHaveBeenCalled();
  });

  it('asks before moving, and moves with the same sign-in', async () => {
    const { entry, linkGoogle, moveWithGoogle } = setUpMember();
    linkGoogle.mockResolvedValue({ error: 'account_has_space' });
    await entry.arrive(CAME_BACK);
    expect(entry.getState()).toEqual({ status: 'askingMove' });
    expect(moveWithGoogle).not.toHaveBeenCalled();
    await Promise.all([entry.move(), entry.move()]);
    expect(moveWithGoogle).toHaveBeenCalledTimes(1);
    expect(moveWithGoogle).toHaveBeenCalledWith(PROOF, 'here', expect.any(AbortSignal));
    expect(entry.getState()).toEqual({ status: 'entered' });
  });

  it('forgets the question when the person cancels', async () => {
    const { entry, linkGoogle, moveWithGoogle } = setUpMember();
    linkGoogle.mockResolvedValue({ error: 'account_has_space' });
    await entry.arrive(CAME_BACK);
    entry.cancel();
    await entry.move();
    expect(moveWithGoogle).not.toHaveBeenCalled();
    expect(entry.getState()).toEqual({ status: 'idle' });
  });

  it('gives up a move that nobody waits for', async () => {
    const { entry, linkGoogle, moveWithGoogle } = setUpMember();
    linkGoogle.mockResolvedValue({ error: 'account_has_space' });
    await entry.arrive(CAME_BACK);
    let signal: AbortSignal | undefined;
    moveWithGoogle.mockImplementation(async (_proof, _id, given) => {
      signal = given;
      entry.cancel();
      return { error: 'cancelled' };
    });
    await entry.move();
    expect(signal?.aborted).toBe(true);
    expect(entry.getState()).toEqual({ status: 'idle' });
  });

  it('asks the same step again', async () => {
    const { entry, linkGoogle, moveWithGoogle } = setUpMember();
    linkGoogle.mockResolvedValueOnce({ error: 'offline' });
    await entry.arrive(CAME_BACK);
    expect(entry.getState()).toEqual({ status: 'failed', error: 'offline', retry: 'link' });
    linkGoogle.mockResolvedValueOnce({ error: 'account_has_space' });
    await entry.retry();
    moveWithGoogle.mockResolvedValueOnce({ error: 'offline' });
    await entry.move();
    expect(entry.getState()).toEqual({ status: 'failed', error: 'offline', retry: 'move' });
    await entry.retry();
    expect(entry.getState()).toEqual({ status: 'entered' });
  });

  it.each(['space_has_account', 'not_member', 'invalid_grant'] as const)(
    'has nothing to ask again after %s',
    async (error) => {
      const { entry, linkGoogle } = setUpMember();
      linkGoogle.mockResolvedValue({ error });
      await entry.arrive(CAME_BACK);
      expect(entry.getState()).toEqual({ status: 'failed', error });
    },
  );
});

describe('a creation whose answer was lost', () => {
  it('is told once in, also after signing in again', async () => {
    const { entry, enterWithGoogle, createWithGoogle } = setUp();
    enterWithGoogle.mockResolvedValueOnce({ error: 'account_without_space' });
    createWithGoogle.mockResolvedValueOnce({ error: 'offline' });
    await entry.arrive(CAME_BACK);
    await entry.create();
    createWithGoogle.mockResolvedValueOnce({ error: 'invalid_grant' });
    await entry.retry();
    await entry.arrive(CAME_BACK);
    expect(entry.getState()).toEqual({ status: 'entered', hasLostCode: true });
    await entry.arrive(CAME_BACK);
    expect(entry.getState()).toEqual({ status: 'entered' });
  });

  it('is forgotten if the code comes after all, and is not one that was refused', async () => {
    const { entry, device, enterWithGoogle, createWithGoogle } = setUp();
    enterWithGoogle.mockResolvedValueOnce({ error: 'account_without_space' });
    await entry.arrive(CAME_BACK);
    createWithGoogle.mockResolvedValueOnce({ error: 'bot_check' });
    await entry.create();
    expect(device.hasLostCode).toBe(false);
    createWithGoogle.mockResolvedValueOnce({ error: 'offline' });
    await entry.retry();
    expect(device.hasLostCode).toBe(true);
    await entry.retry();
    expect(entry.getState().status).toBe('created');
    expect(device.hasLostCode).toBe(false);
  });
});
