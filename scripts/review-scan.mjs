#!/usr/bin/env node
// Runs the free static tools that are installed on the files changed since a base commit.
// Usage: node scripts/review-scan.mjs [--base <ref>] [--trusted]
//
// Scans the checkout in the current folder, so its HEAD must be the commit under review.
// --trusted allows the tools that run code from the checkout (ESLint loads its config, pnpm loads
// .npmrc and hooks). Never pass it for someone else's PR without the owner's OK.
//
// It never installs anything and never prints source lines, only file:line, rule and message.
// Exit code: 0 when every tool ran or was skipped (even with findings), 1 when a tool failed,
// 2 for wrong usage.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const MAX_FINDINGS = 15;
const TIMEOUT_MS = 180_000;
const LINTABLE = /\.[cm]?[jt]sx?$/;
const NOT_REVIEWED =
  /(^|\/)(pnpm-lock\.yaml|uniwind-types\.d\.ts)$|\.(png|jpe?g|webp|gif|ico|ttf|otf|woff2?)$/i;
const DEPENDENCIES = /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const ESLINT_CONFIGS = ['js', 'mjs', 'cjs', 'ts'].map((ext) => `eslint.config.${ext}`);

/** File names and messages come from the PR: no control characters, no long token-like strings. */
const clean = (text) => String(text).replace(/\p{C}+/gu, ' ');
const cleanMessage = (text) =>
  clean(text)
    .replace(/[\w+=-]{32,}/g, '[redacted]')
    .slice(0, 200);

const ran = (findings, note = '') => ({ status: 'ran', findings, note });
const skipped = (note) => ({ status: 'skipped', findings: [], note });
const failed = (note) => ({ status: 'FAILED', findings: [], note: cleanMessage(note) });

/** Runs a command without a shell, so odd file names are never interpreted. */
function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: TIMEOUT_MS,
  });
  return { ...result, missing: result.error?.code === 'ENOENT' };
}

/** Runs a tool and reads its JSON. Anything but an expected exit code and valid JSON is a failure. */
function runJson(command, args, { cwd, okCodes, read }) {
  const result = run(command, args, cwd);
  if (result.missing) return skipped('not installed');
  if (result.error) return failed(result.error.code ?? 'could not run');
  if (!okCodes.includes(result.status)) return failed(`exit code ${result.status}`);
  try {
    return read(JSON.parse(result.stdout));
  } catch {
    return failed('unexpected output');
  }
}

function eslint(root, files) {
  const lintable = files.filter((file) => LINTABLE.test(file));
  if (lintable.length === 0) return skipped('no matching files');
  const bin = path.join(root, 'node_modules/.bin/eslint');
  if (!existsSync(bin)) return skipped('not installed (no node_modules in this checkout)');

  // Each app has its own config, and ESLint must run from the app's folder to find it.
  const folders = Map.groupBy(lintable, (file) => file.split('/').slice(0, 2).join('/'));
  const findings = [];
  const uncovered = [];
  for (const [folder, inFolder] of folders) {
    const cwd = path.join(root, folder);
    if (!ESLINT_CONFIGS.some((name) => existsSync(path.join(cwd, name)))) {
      uncovered.push(...inFolder);
      continue;
    }
    const names = inFolder.map((file) => path.relative(folder, file));
    const result = runJson(bin, ['--format', 'json', '--no-warn-ignored', '--', ...names], {
      cwd,
      okCodes: [0, 1],
      read: (reports) =>
        ran(
          reports.flatMap(({ filePath, messages }) =>
            messages.map(
              ({ line = 1, ruleId, message }) =>
                `${clean(path.relative(cwd, filePath))}:${line} ${ruleId ?? 'parse error'}: ${cleanMessage(message)}`,
            ),
          ),
        ),
    });
    if (result.status !== 'ran') return { ...result, note: `${folder}: ${result.note}` };
    findings.push(...result.findings.map((finding) => `${folder}/${finding}`));
  }
  if (uncovered.length === lintable.length) return skipped('no ESLint config covers these files');
  return ran(
    findings,
    uncovered.length > 0 ? `no ESLint config for: ${clean(uncovered.join(', '))}` : '',
  );
}

function pnpmAudit(root) {
  return runJson('pnpm', ['audit', '--json'], {
    cwd: root,
    okCodes: [0, 1],
    // A network error also exits with 1, but has no advisories.
    read: ({ advisories, error }) => {
      if (error || !advisories) return failed(error?.code ?? 'no advisory data');
      const all = Object.values(advisories);
      const serious = all.filter(({ severity }) => ['high', 'critical'].includes(severity));
      return ran(
        serious.map(
          ({ severity, module_name: name, title, url }) =>
            `${severity} ${clean(name)}: ${clean(title).slice(0, 120)} ${clean(url)}`,
        ),
        `${all.length} advisories in the whole lockfile, old ones included; high and critical listed`,
      );
    },
  });
}

function osvScanner(root) {
  return runJson('osv-scanner', ['scan', '--format', 'json', '-L', 'pnpm-lock.yaml'], {
    cwd: root,
    okCodes: [0, 1],
    read: ({ results }) =>
      ran(
        results.flatMap(({ packages }) =>
          packages.map(
            ({ package: { name, version }, vulnerabilities }) =>
              `${clean(name)}@${clean(version)}: ${vulnerabilities.map(({ id }) => clean(id)).join(', ')}`,
          ),
        ),
        'whole lockfile, old ones included',
      ),
  });
}

function gitleaks(root, base, head) {
  let folder;
  try {
    folder = mkdtempSync(path.join(tmpdir(), 'review-scan-'));
    const report = path.join(folder, 'gitleaks.json');
    // Pointed at the Git data and run from an empty folder: in the checkout, a PR could hide a
    // secret with its own .gitleaks.toml or .gitleaksignore.
    const gitData = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')?.trim();
    if (!gitData) return failed('no Git data');
    // By default leaks and errors both exit with 1, so leaks get their own code.
    const args = ['git', '--redact', '--no-banner', '--exit-code', '3', '--ignore-gitleaks-allow'];
    args.push('--log-opts', `${base}..${head}`, '--report-format', 'json', '--report-path', report);
    const result = run('gitleaks', [...args, gitData], folder);
    if (result.missing) return skipped('not installed');
    if (result.status !== 0 && result.status !== 3) return failed(`exit code ${result.status}`);
    // Only where the secret is, never the match itself.
    return ran(
      JSON.parse(readFileSync(report, 'utf8')).map(
        ({ File, StartLine, RuleID }) => `${clean(File)}:${StartLine} ${clean(RuleID)}`,
      ),
    );
  } catch {
    return failed('unexpected output');
  } finally {
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
}

function semgrep(root, files) {
  if (files.length === 0) return skipped('no matching files');
  const args = ['scan', '--config', 'p/default', '--metrics', 'off', '--json', '--quiet'];
  return runJson('semgrep', [...args, '--', ...files], {
    cwd: root,
    okCodes: [0, 1],
    read: ({ results, errors }) =>
      ran(
        results.map(
          ({ path: file, start, check_id: rule }) => `${clean(file)}:${start.line} ${clean(rule)}`,
        ),
        errors.length > 0 ? `${errors.length} files or rules could not be scanned` : '',
      ),
  });
}

function actionlint(root, files) {
  const workflows = files.filter((file) => WORKFLOW.test(file));
  if (workflows.length === 0) return skipped('no matching files');
  return runJson('actionlint', ['-format', '{{json .}}', ...workflows], {
    cwd: root,
    okCodes: [0, 1],
    read: (problems) =>
      ran(
        (problems ?? []).map(
          ({ filepath, line, kind, message }) =>
            `${clean(filepath)}:${line} ${kind}: ${cleanMessage(message)}`,
        ),
      ),
  });
}

function git(root, ...args) {
  const { status, stdout } = run('git', args, root);
  return status === 0 ? stdout : undefined;
}

function print(name, { status, findings, note }) {
  const result = status === 'ran' ? `${findings.length || 'no'} findings` : status;
  console.log(`${name}: ${result}${note ? ` (${note})` : ''}`);
  for (const finding of findings.slice(0, MAX_FINDINGS)) console.log(`  ${finding}`);
  if (findings.length > MAX_FINDINGS) console.log(`  … ${findings.length - MAX_FINDINGS} more`);
}

function usageError(message) {
  console.error(message);
  process.exit(2);
}

function readOptions() {
  try {
    return parseArgs({
      options: {
        base: { type: 'string', default: 'origin/main' },
        trusted: { type: 'boolean', default: false },
      },
    }).values;
  } catch (error) {
    return usageError(error.message);
  }
}

function main() {
  const { base: baseRef, trusted } = readOptions();
  const root = git(process.cwd(), 'rev-parse', '--show-toplevel')?.trim();
  if (!root) usageError('Not inside a Git checkout');
  const baseCommit = git(root, 'rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`);
  const base = baseCommit && git(root, 'merge-base', baseCommit.trim(), 'HEAD')?.trim();
  if (!base) usageError(`No common commit with ${baseRef}; fetch it or pass --base`);

  const head = git(root, 'rev-parse', 'HEAD')?.trim();
  const diff = git(root, 'diff', '--name-only', '-z', `${base}..${head}`);
  if (diff === undefined) usageError('git diff failed');
  const changed = diff.split('\0').filter(Boolean);
  // Deleted files count for the dependency checks, but there is nothing left in them to scan.
  const files = changed.filter(
    (file) => !NOT_REVIEWED.test(file) && existsSync(path.join(root, file)),
  );
  const dependenciesChanged = changed.some((file) => DEPENDENCIES.test(file));

  console.log(`Range: ${base}..${head}`);
  console.log(`Changed files: ${changed.length}, to review: ${files.length}`);
  for (const file of files) console.log(`  ${clean(file)}`);
  if (git(root, 'status', '--porcelain')) {
    console.log(
      'Warning: uncommitted or untracked files in this checkout; tools that read files see them.',
    );
  }

  const untrusted = () => skipped('runs code from the checkout; needs --trusted');
  const noDependencies = () => skipped('dependencies not changed');
  const audit = trusted ? pnpmAudit : untrusted;
  const results = {
    eslint: trusted ? eslint(root, files) : untrusted(),
    'pnpm audit': dependenciesChanged ? audit(root) : noDependencies(),
    'osv-scanner': dependenciesChanged ? osvScanner(root) : noDependencies(),
    gitleaks: gitleaks(root, base, head),
    semgrep: semgrep(root, files),
    actionlint: actionlint(root, files),
  };
  for (const [name, result] of Object.entries(results)) print(name, result);
  if (git(root, 'rev-parse', 'HEAD')?.trim() !== head) {
    console.log('FAILED: HEAD changed during the scan; run it again.');
    process.exitCode = 1;
  }
  if (Object.values(results).some(({ status }) => status === 'FAILED')) process.exitCode = 1;
}

main();
