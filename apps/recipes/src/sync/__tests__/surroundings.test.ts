import { AppState } from 'react-native';

import { createServerClock } from '../server-clock';
import { appSurroundings, socketUrl } from '../surroundings';

jest.mock('@/lib/chef/device-storage', () => ({ deviceStorage: {} }));

it('sends the ticket without encryption only to a local API in development', () => {
  const path = '/sync/ws?ticket=a%2Fb';
  expect(socketUrl('https://api.dev', 'a/b', false)).toBe(`wss://api.dev${path}`);
  expect(socketUrl('https://api.dev', 'a/b', true)).toBe(`wss://api.dev${path}`);
  expect(socketUrl('http://localhost:8787', 'a/b', true)).toBe(`ws://localhost:8787${path}`);
  expect(socketUrl('http://localhost:8787', 'a/b', false)).toBe(`wss://localhost:8787${path}`);
});

it('counts the server time without a clock that jumps, and never goes back', () => {
  let time = 500;
  const serverNow = createServerClock(1_000_000, () => time);
  expect(serverNow()).toBe(1_000_000);
  time = 900;
  expect(serverNow()).toBe(1_000_400);
  time = 100;
  expect(serverNow()).toBe(1_000_000);
});

it('is hidden only in the background, and stops watching', () => {
  const remove = jest.fn();
  const listen = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove } as unknown as ReturnType<typeof AppState.addEventListener>);
  const stop = appSurroundings.watchVisibility(() => undefined);
  stop();
  expect(listen).toHaveBeenCalledWith('change', expect.any(Function));
  expect(remove).toHaveBeenCalledTimes(1);
  AppState.currentState = 'inactive';
  expect(appSurroundings.isVisible()).toBe(true);
  AppState.currentState = 'background';
  expect(appSurroundings.isVisible()).toBe(false);
  listen.mockRestore();
});

it('counts as online where nobody says otherwise', () => {
  expect(appSurroundings.isOnline()).toBe(true);
  expect(() => appSurroundings.watchOnline(() => undefined)()).not.toThrow();
});
