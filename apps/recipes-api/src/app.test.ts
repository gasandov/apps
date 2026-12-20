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
