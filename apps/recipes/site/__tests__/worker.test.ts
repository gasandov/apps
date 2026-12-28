import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import site, { HASHED_FOLDERS } from '../worker';

const page = new Response('<!DOCTYPE html>');
const env = { ASSETS: { fetch: jest.fn(async () => page) } };
const ask = (path: string) => site.fetch(new Request(`https://recetas.test${path}`), env);

test.each([
  '/_expo/static/js/web/entry-0123.js',
  '/_expo/static/css/global-0123.css',
  '/assets/assets/fonts/dm-sans-bold.0123.woff2',
])('a file of another version, %s, is not found and not kept', async (path) => {
  const response = await ask(path);
  expect(response.status).toBe(404);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(env.ASSETS.fetch).not.toHaveBeenCalled();
});

test('any other address opens the app', async () => {
  await expect(ask('/recipes/0123')).resolves.toBe(page);
});

test('only the folders that the worker answers for are kept for a year', () => {
  const rules = readFileSync(join(__dirname, '../../public/_headers'), 'utf8');
  const paths = rules.split('\n').filter((line) => line.startsWith('/'));
  expect(paths).toEqual(HASHED_FOLDERS.map((folder) => `${folder}*`));
});
