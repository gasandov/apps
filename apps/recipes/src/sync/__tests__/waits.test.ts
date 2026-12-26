import { ANSWER_LIMIT_MS, createWaits, setRealTimer } from '../waits';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const never = () => new Promise<never>(() => undefined);

it('gives the answer, or its error', async () => {
  const waits = createWaits(setRealTimer);
  await expect(waits.answer(async () => 'yes')).resolves.toBe('yes');
  await expect(waits.answer(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
  expect(jest.getTimerCount()).toBe(0);
});

it('gives up on an answer that never comes', async () => {
  const waits = createWaits(setRealTimer);
  const waiting = expect(waits.answer(never)).rejects.toThrow('no answer');
  await jest.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
  await waiting;
});

it('waits again if something stopped being true before the caller goes on', async () => {
  const waits = createWaits(setRealTimer);
  const listeners = new Set<() => void>();
  let isIdle = false;
  let ended = false;
  const change = (value: boolean) => {
    isIdle = value;
    [...listeners].forEach((listener) => listener());
  };
  const waiting = waits
    .until(
      () => isIdle,
      (onChange) => {
        listeners.add(onChange);
        return () => listeners.delete(onChange);
      },
    )
    .then(() => (ended = true));
  change(true);
  change(false);
  await jest.advanceTimersByTimeAsync(10);
  expect(ended).toBe(false);
  change(true);
  await waiting;
  expect(listeners.size).toBe(0);
});

it('ends everything at once, and starts nothing more', async () => {
  const waits = createWaits(setRealTimer);
  const all = [
    waits.pause(1_000),
    waits.answer(never),
    waits.until(
      () => false,
      () => () => undefined,
    ),
  ];
  waits.end();
  for (const waiting of all) {
    await expect(waiting).rejects.toThrow('stopped');
  }
  const ask = jest.fn(never);
  await expect(waits.answer(ask)).rejects.toThrow('stopped');
  expect(ask).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});
