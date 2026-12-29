import { describe, expect, it } from 'vitest';
import { createTestServer } from '../sync/test-server';
import { googleConfig } from './sign-in';
import { goTo } from './test-browser';

/** The Worker as it is deployed (`index.ts`), before and after the owner sets the secrets. */

const SECRETS = {
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  BETTER_AUTH_SECRET: 'q7Vd2Zp9LxT4mWb8RkY3nHc6JsF1gUeA',
};
const ORIGINS = { API_ORIGIN: 'https://api.example', SITE_ORIGIN: 'https://recetas.example' };
const START = `/auth/start?to=web&challenge=${'a'.repeat(64)}`;

async function ask(vars: Readonly<Record<string, string>>) {
  const { server, start } = createTestServer(vars, '../index.ts');
  try {
    const url = await start();
    const get = (path: string) => goTo(new URL(path, url));
    const ways: unknown = await (await get('/sync/ways')).json();
    return {
      ways,
      health: (await get('/health')).status,
      start: (await get(START)).status,
      callback: (await get('/auth/callback/google?code=x&state=y')).status,
      spaces: await Promise.all(
        ['enter', 'create', 'link'].map(
          async (path) =>
            (await fetch(new URL(`/sync/google/${path}`, url), { method: 'POST' })).status,
        ),
      ),
      logs: JSON.stringify(server.getLogs()),
    };
  } finally {
    await server.close();
  }
}

describe('Google sign-in', () => {
  it('is off until everything is set', async () => {
    const all = { ...SECRETS, ...ORIGINS };
    expect(googleConfig(all)).toBeDefined();
    for (const name of Object.keys(all)) {
      expect(googleConfig({ ...all, [name]: '' })).toBeUndefined();
    }
    expect(await ask({ ...all, BETTER_AUTH_SECRET: '' })).toMatchObject({
      ways: { google: false },
      health: 200,
      start: 404,
      callback: 404,
      spaces: [404, 404, 404],
    });
  });

  it('is on, and loaded when the Worker starts, once it is', async () => {
    const { logs, ...answers } = await ask({ ...SECRETS, ...ORIGINS });
    expect(answers).toEqual({
      ways: { google: true },
      health: 200,
      start: 302,
      callback: 400,
      spaces: [400, 400, 400],
    });
    expect(logs).not.toContain('could not be loaded');
  });

  it('leaves the rest of the API working if it can not be loaded', async () => {
    const broken = await ask({ ...SECRETS, ...ORIGINS, API_ORIGIN: 'not an address' });
    expect(broken).toMatchObject({ health: 200, start: 302 });
    expect(broken.logs).toContain('could not be loaded');
  });
});
