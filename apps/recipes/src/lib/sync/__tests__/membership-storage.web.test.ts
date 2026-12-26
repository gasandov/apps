import { MEMBERSHIP_KEY } from '../membership';
import { membershipStorage } from '../membership-storage.web';

const kept = new Map<string, string>();
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const original = Object.getOwnPropertyDescriptors(globalThis);
const fakes = {
  window: new EventTarget(),
  document: page,
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, text: string) => kept.set(key, text),
    removeItem: (key: string) => kept.delete(key),
  },
};
const names = ['window', 'document', 'localStorage'] as const;

beforeAll(() => {
  names.forEach((name) =>
    Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true }),
  );
});
afterAll(() => {
  for (const name of names) {
    const descriptor = original[name];
    Reflect.deleteProperty(globalThis, name);
    if (descriptor !== undefined) {
      Object.defineProperty(globalThis, name, descriptor);
    }
  }
});

it('uses the data of the site', async () => {
  expect(membershipStorage.getItem(MEMBERSHIP_KEY)).toBeNull();
  membershipStorage.setItem(MEMBERSHIP_KEY, 'text');
  expect(kept.get(MEMBERSHIP_KEY)).toBe('text');
  expect(membershipStorage.getItem(MEMBERSHIP_KEY)).toBe('text');
  await membershipStorage.removeItem(MEMBERSHIP_KEY);
  expect(membershipStorage.getItem(MEMBERSHIP_KEY)).toBeNull();
});

it('hears of other tabs, of cleared data and of coming back', () => {
  const onChange = jest.fn();
  const stop = membershipStorage.watch(MEMBERSHIP_KEY, onChange);
  const tell = (key: string | null) =>
    fakes.window.dispatchEvent(Object.assign(new Event('storage'), { key }));
  tell('other');
  expect(onChange).not.toHaveBeenCalled();
  tell(MEMBERSHIP_KEY);
  tell(null);
  page.dispatchEvent(new Event('visibilitychange'));
  expect(onChange).toHaveBeenCalledTimes(3);
  stop();
  tell(null);
  page.dispatchEvent(new Event('visibilitychange'));
  expect(onChange).toHaveBeenCalledTimes(3);
});
