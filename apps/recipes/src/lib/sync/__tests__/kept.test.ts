import { createKept } from '../kept';

const KEY = 'key';
const ME = 'membership-1';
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
  device.openTab().update(ME, add('a'));
  const again = device.openTab();
  expect(again.getState(ME)).toEqual(['a']);
  expect(again.getState(ME)).toBe(again.getState(ME));
  again.update(ME, () => EMPTY);
  expect(device.openTab().getState(ME)).toBe(EMPTY);
});

it('reads nothing until asked, and writes nothing if nothing changes', () => {
  const device = createDevice();
  const kept = device.openTab();
  expect(device.reads).toBe(0);
  kept.getState(ME);
  kept.update(ME, () => EMPTY);
  kept.update(ME, (now) => now);
  expect(device.writes).toBe(0);
});

it('is the same in two tabs', () => {
  const device = createDevice();
  const [one, two] = [device.openTab(), device.openTab()];
  const onChange = jest.fn();
  one.watch(() => undefined);
  const stop = two.watch(onChange);
  one.update(ME, add('a'));
  expect(two.getState(ME)).toEqual(['a']);
  two.update(ME, add('b'));
  expect(one.getState(ME)).toEqual(['a', 'b']);
  onChange.mockClear();
  one.update(ME, () => EMPTY);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(two.getState(ME)).toBe(EMPTY);
  stop();
  one.update(ME, add('c'));
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('adds to what another tab wrote, also without having heard of it', () => {
  const device = createDevice();
  const [one, two] = [device.openTab(), device.openTab()];
  two.getState(ME);
  one.update(ME, add('a'));
  two.update(ME, add('b'));
  expect(device.openTab().getState(ME)).toEqual(['a', 'b']);
});

it('lasts while the app is open if it can not be written', () => {
  const device = createDevice();
  device.canWrite = false;
  const kept = device.openTab();
  kept.update(ME, add('a'));
  kept.update(ME, add('b'));
  expect(kept.getState(ME)).toEqual(['a', 'b']);
  kept.update(ME, () => EMPTY);
  expect(kept.getState(ME)).toBe(EMPTY);
});

it.each(['{broken', '["a"]', '{"id":1,"value":["a"]}', 'null'])(
  'is empty if what is there makes no sense: %s',
  (text) => {
    const device = createDevice();
    device.texts.set(KEY, text);
    expect(device.openTab().getState(ME)).toEqual([]);
  },
);

it('finds what another tab wrote while nobody was listening here', () => {
  const device = createDevice();
  const [one, two] = [device.openTab(), device.openTab()];
  two.watch(() => undefined)();
  one.update(ME, add('a'));
  expect(two.getState(ME)).toEqual(EMPTY);
  two.watch(() => undefined);
  expect(two.getState(ME)).toEqual(['a']);
});

describe('what is kept of another membership', () => {
  const NEXT = 'membership-2';

  it('is ignored, and then replaced', () => {
    const device = createDevice();
    const kept = device.openTab();
    kept.update(ME, add('a'));
    expect(kept.getState(NEXT)).toBe(EMPTY);
    expect(device.openTab().getState(NEXT)).toBe(EMPTY);
    kept.update(NEXT, add('b'));
    expect(device.openTab().getState(NEXT)).toEqual(['b']);
    expect(device.openTab().getState(ME)).toBe(EMPTY);
  });

  it('is not touched by a change that changes nothing', () => {
    const device = createDevice();
    device.openTab().update(NEXT, add('b'));
    device.openTab().update(ME, () => EMPTY);
    expect(device.openTab().getState(NEXT)).toEqual(['b']);
  });
});
