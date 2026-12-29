import { hashSecret, isToken } from '@apps/shared';

import { createGoogleSignIn, SIGN_IN_KEY } from '../google-sign-in';

const GRANT = 'a'.repeat(64);
const CAME_BACK = { kind: 'google', grant: GRANT } as const;

function openTab(kept = new Map<string, string>()) {
  const signIn = createGoogleSignIn({
    apiUrl: 'https://api.test',
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    },
  });
  return { kept, signIn };
}
afterEach(() => jest.useRealTimers());

it('sends only the hash of its secret, and shows the secret with the answer, once', async () => {
  const { kept, signIn } = openTab();
  const address = new URL(await signIn.begin());
  expect(address.origin + address.pathname).toBe('https://api.test/auth/start');
  expect(address.searchParams.get('to')).toBe('web');
  // The page loads again on the way back.
  const back = openTab(kept).signIn;
  const result = back.end(CAME_BACK);
  if (result === undefined || !('proof' in result)) throw new Error('No proof');
  const { grant, verifier } = result.proof;
  expect(grant).toBe(GRANT);
  expect(isToken(verifier)).toBe(true);
  expect(address.searchParams.get('challenge')).toBe(await hashSecret(verifier));
  expect(address.href).not.toContain(verifier);
  expect(kept.size).toBe(0);
  expect(back.end(CAME_BACK)).toEqual({ problem: 'notOurs' });
});

it('uses another secret each time', async () => {
  const { signIn } = openTab();
  expect(await signIn.begin()).not.toBe(await signIn.begin());
});

it.each([
  ['cancelled', 'cancelled'],
  ['daily_limit', 'daily_limit'],
  ['failed', 'failed'],
  ['anything else', 'failed'],
])('says why Google brought nothing: %s', async (error, problem) => {
  const { kept, signIn } = openTab();
  await signIn.begin();
  expect(signIn.end({ kind: 'googleError', error })).toEqual({ problem });
  expect(kept.size).toBe(0);
});

it('knows an answer that is not of this tab, or is no grant', async () => {
  const { signIn } = openTab();
  expect(signIn.end(CAME_BACK)).toEqual({ problem: 'notOurs' });
  await signIn.begin();
  expect(signIn.end({ kind: 'google', grant: 'other' })).toEqual({ problem: 'notOurs' });
});

it('knows that someone came back without an answer, and for how long that matters', async () => {
  jest.useFakeTimers();
  const { signIn } = openTab();
  expect(signIn.end()).toBeUndefined();
  await signIn.begin();
  expect(signIn.end()).toEqual({ problem: 'noAnswer' });
  expect(signIn.end()).toBeUndefined();
  await signIn.begin();
  jest.advanceTimersByTime(10 * 60_000);
  expect(signIn.end()).toBeUndefined();
});

it.each(['', 'not json', '{"at":1}', '{"verifier":5,"at":1}'])(
  'takes something else that is kept for nothing: %j',
  (text) => {
    expect(openTab(new Map([[SIGN_IN_KEY, text]])).signIn.end()).toBeUndefined();
  },
);

it('does not start if the browser keeps nothing, and forgets nothing it can not read', async () => {
  const blocked = () => {
    throw new Error('Blocked');
  };
  const signIn = createGoogleSignIn({
    apiUrl: 'https://api.test',
    storage: { getItem: blocked, setItem: blocked, removeItem: blocked },
  });
  await expect(signIn.begin()).rejects.toThrow('Blocked');
  signIn.noteLostCode();
  expect(signIn.takeLostCode()).toBe(false);
  expect(signIn.end()).toBeUndefined();
  expect(signIn.end(CAME_BACK)).toEqual({ problem: 'notOurs' });
});

it('brings back the place that it was started for', async () => {
  const { kept, signIn } = openTab();
  await signIn.begin('here');
  expect(openTab(kept).signIn.end(CAME_BACK)).toMatchObject({ place: 'here' });
  await signIn.begin();
  expect(signIn.end(CAME_BACK)).not.toHaveProperty('place');
});

it('remembers a lost code until it is told, also after another sign-in', async () => {
  const { kept, signIn } = openTab();
  expect(signIn.takeLostCode()).toBe(false);
  signIn.noteLostCode();
  await signIn.begin();
  const back = openTab(kept).signIn;
  back.end(CAME_BACK);
  expect(back.takeLostCode()).toBe(true);
  expect(back.takeLostCode()).toBe(false);
});
