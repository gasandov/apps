import { createSaveQueue } from '../save-queue';

/** A write that ends only when the test says so. */
function manualWrites() {
  const endings: ((saved: boolean) => void)[] = [];
  const write = jest.fn(() => new Promise<boolean>((resolve) => endings.push(resolve)));
  return { write, end: (index: number, saved: boolean) => endings[index]?.(saved) };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('createSaveQueue', () => {
  it('writes once for calls made together', async () => {
    const write = jest.fn(async () => true);
    const save = createSaveQueue(write, () => undefined);
    await expect(Promise.all([save(), save()])).resolves.toEqual([true, true]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('gives a call made during a write the result of the next write', async () => {
    const { write, end } = manualWrites();
    const results: boolean[] = [];
    const save = createSaveQueue(write, (saved) => results.push(saved));
    const first = save();
    await settle();
    const second = save();
    const third = save();
    await settle();
    expect(write).toHaveBeenCalledTimes(1); // Never two at once.

    end(0, true);
    await expect(first).resolves.toBe(true);
    await settle();
    end(1, false);
    await expect(Promise.all([second, third])).resolves.toEqual([false, false]);
    expect(write).toHaveBeenCalledTimes(2);
    expect(results).toEqual([true, false]); // The newer failure comes last.
  });

  it('counts a write that throws as failed, and keeps working', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const write = jest.fn(async () => true).mockRejectedValueOnce(new Error('disk'));
    const save = createSaveQueue(write, () => undefined);
    await expect(save()).resolves.toBe(false);
    await expect(save()).resolves.toBe(true);
    log.mockRestore();
  });
});
