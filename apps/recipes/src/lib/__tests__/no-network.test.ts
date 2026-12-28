import { createSyncClient } from '../sync/client';

/** As a module that takes it when it is imported. */
const takenFetch = jest.requireActual<{ fetcher: typeof fetch }>('./takes-fetch').fetcher;
const SECRET = 'https://user:pass@api.test/sync/ws?ticket=secret#code';

it.each([
  ['a text', SECRET],
  ['a URL', new URL(SECRET)],
  ['a request', new Request('https://api.test/sync/ws?ticket=secret')],
])('no test can use fetch with %s, and the error has no secrets', async (_case, address) => {
  for (const ask of [fetch, takenFetch]) {
    const asking = ask(address, { method: 'POST', body: 'private' });
    await expect(asking).rejects.toThrow(
      /^Tests can't use the network: fetch https:\/\/api\.test\/sync\/ws\. Give the code a fake one\.$/,
    );
  }
});

it('no test can open a socket', () => {
  expect(() => new WebSocket('wss://api.test/sync/ws?ticket=secret')).toThrow(
    /: WebSocket wss:\/\/api\.test\/sync\/ws\. /,
  );
});

it('stays blocked after a test restores its fakes, which work', async () => {
  const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('fake'));
  expect(await (await fetch(SECRET)).text()).toBe('fake');
  spy.mockRestore();
  await expect(fetch(SECRET)).rejects.toThrow("Tests can't use the network");
});

it('leaves a client without its own fetch offline', async () => {
  const client = createSyncClient({
    baseUrl: 'https://api.test',
    getDeviceId: () => 'device',
    getTurnstileToken: async () => 'person',
  });
  expect(await client.createSpace()).toEqual({ error: 'offline' });
});
