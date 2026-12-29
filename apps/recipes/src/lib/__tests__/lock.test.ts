import { createLock } from '../lock';

it('is taken once until it is given back, and says so to who watches', () => {
  const lock = createLock();
  const seen: boolean[] = [];
  const stop = lock.watch(() => seen.push(lock.isTaken()));
  const giveBack = lock.take();
  expect(lock.take()).toBeUndefined();
  expect(giveBack?.()).toBe(true);
  expect(giveBack?.()).toBe(false);
  expect(seen).toEqual([true, false]);
  stop();
  expect(lock.take()).toBeDefined();
  expect(seen).toHaveLength(2);
});

it('is not given back by who had it before', () => {
  const lock = createLock();
  const old = lock.take();
  lock.free();
  const current = lock.take();
  expect(old?.()).toBe(false);
  expect(lock.isTaken()).toBe(true);
  expect(current?.()).toBe(true);
});
