import { withTimeLimit } from '../time-limit';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('withTimeLimit', () => {
  it('gives the result, or the error, of an action that ends in time', async () => {
    await expect(withTimeLimit(100, async () => 'done')).resolves.toBe('done');
    await expect(
      withTimeLimit(100, async () => {
        throw new Error('disk');
      }),
    ).rejects.toThrow('disk');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('rejects and tells the action to stop when time is up', async () => {
    let signal: AbortSignal | undefined;
    const limited = withTimeLimit(100, (given) => {
      signal = given;
      return new Promise<void>(() => undefined);
    });
    jest.advanceTimersByTime(99);
    expect(signal?.aborted).toBe(false);
    jest.advanceTimersByTime(1);
    await expect(limited).rejects.toThrow('100 ms');
    expect(signal?.aborted).toBe(true);
  });
});
