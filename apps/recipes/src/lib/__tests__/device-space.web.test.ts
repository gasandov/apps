import { askToKeepData, getSpaceUse } from '../device-space.web';

const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function setStorage(storage: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value: { storage }, configurable: true });
}

afterEach(() => {
  if (original) {
    Object.defineProperty(globalThis, 'navigator', original);
  } else {
    Reflect.deleteProperty(globalThis, 'navigator');
  }
});

const refuse = () => Promise.reject(new TypeError('Storage is disabled'));

it('reads the estimate of the browser', async () => {
  setStorage({ estimate: () => Promise.resolve({ usage: 20, quota: 100 }) });
  await expect(getSpaceUse()).resolves.toEqual({ usedBytes: 20, limitBytes: 100 });
});

it.each([
  ['has no storage manager', undefined],
  ['has an old storage manager', {}],
  ['refuses', { estimate: refuse, persist: refuse }],
])('does nothing when the browser %s', async (_case, storage) => {
  setStorage(storage);
  await expect(getSpaceUse()).resolves.toBeUndefined();
  await expect(askToKeepData()).resolves.toBeUndefined();
});

it('asks the browser to keep the data', async () => {
  const persist = jest.fn(() => Promise.resolve(false));
  setStorage({ persist });
  await askToKeepData();
  expect(persist).toHaveBeenCalledTimes(1);
});
