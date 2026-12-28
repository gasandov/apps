import { expect, it } from 'vitest';

it('no test can use the network, nor sees secrets in the error', async () => {
  const address = 'https://api.test/sync/ws?ticket=secret';
  await expect(fetch(address)).rejects.toThrow(
    /^Tests can't use the network: fetch https:\/\/api\.test\/sync\/ws\. /,
  );
  await expect(fetch('http://localhost.api.test')).rejects.toThrow("Tests can't use the network");
  expect(() => new WebSocket(address)).toThrow("Tests can't use the network: WebSocket");
});
