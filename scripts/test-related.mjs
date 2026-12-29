// Runs only the tests that this branch's changes touch: `pnpm test:related`, also before each push.
// GitHub runs all of them on every pull request to main (docs/decisions/0011-local-hooks-lean-ci.md).
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const APP = 'apps/recipes/';
const API = 'apps/recipes-api/';
/** What starts the API in Cloudflare's local runtime: it doesn't import the code that it runs. */
const API_SERVER = `${API}src/sync/test-server.ts`;

/** Every screen uses it, so it would run nearly all the tests. The type check covers its keys. */
const TEXTS = `${APP}src/i18n/es.ts`;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const root = git('rev-parse', '--show-toplevel');
const changed = git('diff', '--name-only', '--diff-filter=d', 'origin/main...HEAD')
  .split('\n')
  .filter((file) => /\.[jt]sx?$/.test(file) && file !== TEXTS);

const runs = [
  {
    folder: APP,
    command: ['jest', '--passWithNoTests', '--findRelatedTests'],
    files: changed.filter((file) => file.startsWith(APP)),
  },
  {
    folder: API,
    command: ['vitest', 'related', '--run', '--passWithNoTests'],
    // Its tests also use the app's code and the shared one.
    files: changed.some((file) => file.startsWith(`${API}src/`) && !file.includes('.test.'))
      ? [...changed, API_SERVER]
      : changed,
  },
];

for (const { folder, command, files } of runs) {
  if (files.length === 0) {
    console.log(`${folder} nothing to test`);
    continue;
  }
  const { status } = spawnSync('pnpm', ['exec', ...command, ...files.map((f) => join(root, f))], {
    cwd: join(root, folder),
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(1);
}
