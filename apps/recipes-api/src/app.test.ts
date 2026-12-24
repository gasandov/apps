import { describe, expect, it } from 'vitest';
import { app } from './app';

describe('GET /health', () => {
  it('answers ok', async () => {
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', service: 'recipes-api' });
  });

  it('returns 404 for unknown routes', async () => {
    const res = await app.request('/nope');
    expect(res.status).toBe(404);
  });
});

describe('CORS', () => {
  it('lets the web app call the API with our headers', async () => {
    const res = await app.request('/chef/chat', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://recipes.apps-recipes-api.workers.dev',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers':
          'authorization,x-device-id,x-turnstile-token,content-type',
      },
    });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://recipes.apps-recipes-api.workers.dev',
    );
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-Device-Id');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
  });
});
