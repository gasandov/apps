import { createKept } from '../kept';

const KEY = 'key';
const EMPTY: readonly string[] = [];
const parse = (saved: unknown) =>
  Array.isArray(saved) ? saved.filter((item) => typeof item === 'string') : EMPTY;

/** A browser's storage, with what each of its tabs watches. */
function createDevice() {
  const texts = new Map<string, string>();
  const watchers = new Set<() => void>();
  const device = { texts, canWrite: true, reads: 0, writes: 0, openTab };
  function openTab() {
    let own: (() => void) | undefined;
    return createKept({
      key: KEY,
      parse,
      empty: EMPTY,
      storage: {
        getItem(key) {
          device.reads++;
          return texts.get(key) ?? null;
        },
        setItem(key, value) {
          if (!device.canWrite) throw new Error('Full');
          device.writes++;
          texts.set(key, value);
          watchers.forEach((watcher) => watcher !== own && watcher());
        },
      },
      watch(_key, onChange) {
        own = onChange;
        watchers.add(onChange);
        return () => watchers.delete(onChange);
      },
    });
  }
  return device;
}
const add = (item: string) => (now: readonly string[]) => [...now, item];

it('is still there after closing the app, until it is cleared', () => {
  const device = createDevice();
  device.openTab().update(add('a'));
  const again = device.openTab();
  expect(again.getState()).toEqual(['a']);
  expect(again.getState()).toBe(again.getState());
  again.clear();
  expect(device.openTab().getState()).toBe(EMPTY);
});

it('reads nothing until asked, and writes nothing if nothing changes', () => {
  const device = createDevice();
  const kept = device.openTab();
  expect(device.reads).toBe(0);
  kept.getState();
  kept.clear();
  kept.update((now) => now);
  expect(device.writes).toBe(0);
});

it('is the same in two tabs', () => {
  const device = createDevice();
  const [one, two] = [device.openTab(), device.openTab()];
  const onChange = jest.fn();
  one.watch(() => undefined);
  const stop = two.watch(onChange);
  one.update(add('a'));
  expect(two.getState()).toEqual(['a']);
  two.update(add('b'));
  expect(one.getState()).toEqual(['a', 'b']);
  onChange.mockClear();
  one.clear();
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(two.getState()).toBe(EMPTY);
  stop();
  one.update(add('c'));
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('adds to what another tab wrote, also without having heard of it', () => {
  const device = createDevice();
  const [one, two] = [device.openTab(), device.openTab()];
  two.getState();
  one.update(add('a'));
  two.update(add('b'));
  expect(device.openTab().getState()).toEqual(['a', 'b']);
});

it('lasts while the app is open if it can not be written', () => {
  const device = createDevice();
  device.canWrite = false;
  const kept = device.openTab();
  kept.update(add('a'));
  kept.update(add('b'));
  expect(kept.getState()).toEqual(['a', 'b']);
  kept.clear();
  expect(kept.getState()).toBe(EMPTY);
});

it.each(['{broken', '{"a":1}', 'null'])('is empty if what is there makes no sense: %s', (text) => {
  const device = createDevice();
  device.texts.set(KEY, text);
  expect(device.openTab().getState()).toEqual([]);
});
