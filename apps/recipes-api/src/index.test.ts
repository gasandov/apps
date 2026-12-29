import { expect, it, vi } from 'vitest';

vi.mock('./google/sign-in', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./google/sign-in')>()),
  loadGoogleSignIn: vi.fn(() => new Promise(() => {})),
}));
vi.mock('cloudflare:workers', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  env: {
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret',
    BETTER_AUTH_SECRET: 'q7Vd2Zp9LxT4mWb8RkY3nHc6JsF1gUeA',
    API_ORIGIN: 'https://api.example',
    SITE_ORIGIN: 'https://recetas.example',
  },
}));

it('starts the Worker although Google sign-in never ends loading', async () => {
  const { loadGoogleSignIn } = await import('./google/sign-in');
  const { default: worker } = await import('./index');
  expect(loadGoogleSignIn).toHaveBeenCalledOnce();
  expect((await worker.fetch(new Request('https://api.example/health'))).status).toBe(200);
});
