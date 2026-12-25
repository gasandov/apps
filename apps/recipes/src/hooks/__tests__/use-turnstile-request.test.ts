import { act } from 'react';

import { getTurnstileToken } from '@/lib/chef/turnstile';
import { renderHook } from '@/test-utils/render-hook';

import { useTurnstileRequest } from '../use-turnstile-request';

const QUIET_MS = 1000;
const INTERACTIVE_MS = 90_000;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

/** Asks for a token and notes how it ends. */
async function ask() {
  const outcome = jest.fn();
  await act(async () => {
    getTurnstileToken().then(outcome, (error: Error) => outcome(error.message));
  });
  return outcome;
}

describe('useTurnstileRequest', () => {
  it('ends a check that takes too long, with more time once the user has to tap', async () => {
    const { current, unmount } = await renderHook(() => useTurnstileRequest(QUIET_MS));

    const quiet = await ask();
    await wait(QUIET_MS - 1);
    expect(quiet).not.toHaveBeenCalled();
    await wait(1);
    expect(quiet).toHaveBeenCalledWith('Turnstile timed out');
    expect(current().request).toBeUndefined();

    const tapped = await ask();
    await act(async () => current().showInteractive());
    expect(current().interactive).toBe(true);
    await wait(INTERACTIVE_MS - 1);
    expect(tapped).not.toHaveBeenCalled();
    await wait(1);
    expect(tapped).toHaveBeenCalledWith('Turnstile timed out');

    await ask();
    expect(current().interactive).toBe(false); // The next check starts invisible again.
    await unmount();
  });
});
