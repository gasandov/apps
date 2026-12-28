/**
 * Measures how fast the exported web app starts and answers, as in docs/speed-baseline.md:
 *
 *   node scripts/speed/measure.mjs <export folder> [--runs 5] [--only bytes|start|parts|use] [--json file]
 *     [--cpu 4] [--recipes 0,100,1000]
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { startChrome } from './chrome.mjs';
import { timeByPart, usedByPackage } from './parts.mjs';
import { probe } from './probe.mjs';
import { savedContent } from './seed.mjs';
import { readSite, serveSite, sizesOf } from './site.mjs';
import { weigh } from './sources.mjs';

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: 'string', default: '5' },
    recipes: { type: 'string', default: '0,100,1000' },
    cpu: { type: 'string', default: '4' },
    only: { type: 'string' },
    json: { type: 'string' },
  },
});
const runs = Number(options.runs);
const [folder = 'dist'] = positionals;

/** "Slow 4G" of Chrome's devtools: 1.6 Mbps and 150 ms, with the factors it applies to each. */
const SLOW_4G = {
  offline: false,
  latency: 150 * 3.75,
  downloadThroughput: ((1.6 * 1000 * 1000) / 8) * 0.9,
  uploadThroughput: ((750 * 1000) / 8) * 0.9,
};
const CPU_SLOWDOWN = Number(options.cpu);
const PHONE = { width: 412, height: 823, deviceScaleFactor: 1.75, mobile: true };
/** The page has settled once it has not been busy for this long. */
const QUIET_MS = 1500;
const LIMIT_MS = 60_000;

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);
const blockedBy = (tasks) => sum(tasks.map(([, duration]) => Math.max(0, duration - 50)));
const longest = (tasks) => Math.max(0, ...tasks.map(([, duration]) => duration));

function summary(numbers) {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { median, min: sorted[0], max: sorted.at(-1) };
}

/** Prints the median of each number of `results`, with the lowest and the highest. */
function report(title, results) {
  console.log(`\n${title} (load ${loadavg()[0].toFixed(1)})`);
  for (const name of Object.keys(results[0])) {
    const { median, min, max } = summary(results.map((result) => result[name]));
    const [middle, low, high] = [median, min, max].map((number) => Math.round(number));
    console.log(`  ${name.padEnd(28)} ${String(middle).padStart(9)}  (${low} to ${high})`);
  }
}

async function until(tab, condition) {
  const start = Date.now();
  while (!(await tab.run(`Boolean(${condition})`))) {
    if (Date.now() - start > LIMIT_MS) {
      const page = await tab.run('`${location.pathname}: ${document.body.innerText}`');
      throw new Error(`Never happened: ${condition} at ${page.slice(0, 500)}`);
    }
    await wait(50);
  }
}

/** Waits until the page has had no long task and no write for a while. */
const settle = (tab) =>
  until(
    tab,
    `performance.now() - Math.max(0, speed.listShown ?? Infinity, ...speed.longTasks.map(([s, d]) => s + d),
      ...speed.writes.map((w) => w[2])) > ${QUIET_MS}`,
  );

/** A new tab as slow as a phone, about to open the site. */
async function openPhone(chrome) {
  const tab = await chrome.openTab();
  await tab.send('Page.enable');
  await tab.send('Network.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', PHONE);
  await tab.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  await tab.send('Network.emulateNetworkConditions', SLOW_4G);
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${probe})()` });
  return tab;
}

async function visit(tab, origin) {
  await tab.send('Page.navigate', { url: `${origin}/` });
  await until(tab, 'location.href !== "about:blank" && window.speed?.listShown');
  await settle(tab);
  return tab.run(`({ ...speed, cards: document.querySelectorAll('a[href^="/recipes/mock-"],a[href^="/recipes/sample-"]').length,
    resources: performance.getEntriesByType('resource').map(
    ({ name, startTime, responseEnd, transferSize }) => ({ name, startTime, responseEnd, transferSize })) })`);
}

/** The visit's numbers, in the order things happen. */
function startNumbers({ cards, paints, longTasks, reads, writes, json, resources, listShown }) {
  // Those of the page itself: the app asks for the ones of other screens later.
  const scripts = resources.filter(
    ({ name, startTime }) => name.endsWith('.js') && startTime < paints['first-contentful-paint'],
  );
  const fonts = resources.filter(({ name }) => /\.(ttf|woff2)$/.test(name));
  const read = reads.find(([key]) => key === 'content') ?? [undefined, 0, 0, 0];
  const after = longTasks.filter(([start, duration]) => start + duration > listShown);
  return {
    'scripts downloaded': Math.max(...scripts.map(({ responseEnd }) => responseEnd)),
    'first paint': paints['first-paint'] ?? 0,
    'first contentful paint': paints['first-contentful-paint'] ?? 0,
    'IndexedDB: asked': read[1],
    'IndexedDB: answered': read[2],
    'reading took': read[2] - read[1],
    'parsing its JSON took': sum(
      json.filter(([name]) => name === 'parse').map(([, , duration]) => duration),
    ),
    'fonts asked': Math.min(...fonts.map(({ startTime }) => startTime)),
    'fonts downloaded': Math.max(...fonts.map(({ responseEnd }) => responseEnd)),
    'LIST SHOWN': listShown,
    'largest paint': paints.largest ?? 0,
    'reacts at once from': Math.max(listShown, ...after.map(([start, length]) => start + length)),
    'long tasks': longTasks.length,
    'cards made': cards,
    'longest task': longest(longTasks),
    'blocking time': blockedBy(longTasks),
    'blocking after the list': blockedBy(after),
    'characters written': sum(writes.map(([, , , size]) => size)),
    requests: resources.length + 1,
    'bytes received (no HTML)': sum(resources.map(({ transferSize }) => transferSize)),
  };
}

async function seed(chrome, origin, name) {
  const tab = await chrome.openTab();
  await tab.send('Page.enable');
  await tab.send('Page.navigate', { url: `${origin}/__seed/` });
  await until(tab, `location.pathname === '/__seed/' && document.readyState === 'complete'`);
  await tab.run(`(async () => {
    const text = await (await fetch('/__seed/${name}')).text();
    await new Promise((resolve, reject) => {
      const opening = indexedDB.open('recipes-store', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('store');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const transaction = opening.result.transaction('store', 'readwrite');
        transaction.objectStore('store').put(text, 'content');
        transaction.objectStore('store').put('seed', 'version');
        transaction.oncomplete = () => { opening.result.close(); resolve(); };
        transaction.onabort = () => reject(transaction.error);
      };
    });
  })()`);
  await tab.close();
}

/** Runs `action` with a Chrome of its own, whose device has the recipes of `name`. */
async function withDevice(origin, name, action) {
  const profile = mkdtempSync(join(tmpdir(), 'speed-'));
  const chrome = await startChrome(profile);
  try {
    if (name !== '0') await seed(chrome, origin, name);
    return await action(chrome);
  } finally {
    await chrome.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function measureStart(origin, name) {
  const first = [];
  for (let run = 0; run < runs; run++) {
    first.push(
      await withDevice(origin, name, async (chrome) =>
        startNumbers(await visit(await openPhone(chrome), origin)),
      ),
    );
  }
  report(`${name} recipes, first visit`, first);
  const repeat = await withDevice(origin, name, async (chrome) => {
    const visits = [];
    // Chrome keeps the compiled code from the third visit on, so two don't count.
    for (let run = -2; run < runs; run++) {
      const tab = await openPhone(chrome);
      const numbers = startNumbers(await visit(tab, origin));
      if (run >= 0) visits.push(numbers);
      await tab.close();
    }
    return visits;
  });
  report(`${name} recipes, repeat visit`, repeat);
  return { first, repeat };
}

const LABEL = (
  text,
) => `[...document.querySelectorAll('[aria-label],button,[role=button],[role=checkbox],a')]
  .find((it) => it.getClientRects().length > 0 && (it.getAttribute('aria-label') ?? it.textContent).startsWith(${JSON.stringify(text)}))`;

async function press(tab, element) {
  await until(tab, element);
  const point = await tab.run(`(() => {
    const it = ${element};
    it.scrollIntoView({ block: 'center' });
    const { x, y, width, height } = it.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  const mouse = { ...point, button: 'left', clickCount: 1 };
  await tab.send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' });
  await tab.send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' });
}

async function type(tab, text) {
  for (const key of text) {
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key, text: key });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
    // A quick typist on a phone.
    await wait(200);
  }
}

/** What one action costs, from the press until the page settles. `shown` is what it must bring up. */
async function cost(tab, action, shown) {
  await tab.run(`(() => {
    for (const list of [speed.longTasks, speed.events, speed.writes, speed.json]) list.length = 0;
    speed.from = undefined; speed.seen = undefined;
    const isThere = () => Boolean(${shown ?? 'true'});
    const mark = () => (speed.from ??= performance.now());
    addEventListener('pointerdown', mark, { capture: true, once: true });
    addEventListener('keydown', mark, { capture: true, once: true });
    const look = () => {
      if (speed.from !== undefined && isThere()) speed.seen = performance.now();
      else requestAnimationFrame(look);
    };
    look();
  })()`);
  await action();
  await until(tab, 'speed.seen');
  await settle(tab);
  // The slowest event is reported a little later than it ends.
  await wait(100);
  const { from, seen, longTasks, events, writes, json } = await tab.run('speed');
  return {
    'slowest answer': longest(events.map(([, start, duration]) => [start, duration])),
    'shown after': seen - from,
    'longest task': longest(longTasks),
    'all long tasks': sum(longTasks.map(([, duration]) => duration)),
    'making the JSON': sum(json.map(([, , duration]) => duration)),
    'handing it to IndexedDB': sum(writes.map(([, , , , called]) => called)),
    'on disk after': writes.length === 0 ? 0 : Math.max(...writes.map(([, , end]) => end)) - from,
    writes: writes.filter(([key]) => key === 'content').length,
    'characters written': sum(writes.map(([, , , size]) => size)),
  };
}

async function measureUse(origin, name) {
  const steps = new Map();
  await withDevice(origin, name, async (chrome) => {
    for (let run = 0; run < runs; run++) {
      const tab = await openPhone(chrome);
      const note = async (step, action, shown) => {
        const numbers = await cost(tab, action, shown);
        steps.set(step, [...(steps.get(step) ?? []), numbers]);
      };
      await visit(tab, origin);
      const search = `document.querySelector('input')`;
      const card = `document.querySelector('a[href^="/recipes/mock-"]')`;
      const isList = `location.pathname === '/' && ${card}`;
      await press(tab, search);
      await settle(tab);
      await note('typing «pollo» in the search', () => type(tab, 'pollo'));
      await note('deleting it, letter by letter', async () => {
        for (let letter = 0; letter < 5; letter++) {
          const key = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
          await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key });
          await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
          await wait(200);
        }
      });
      await note('opening the filters', () => press(tab, LABEL('Filtros')), LABEL('Favoritas'));
      await note('filtering by favorites', () => press(tab, LABEL('Favoritas')));
      await press(tab, LABEL('Quitar filtros'));
      await settle(tab);
      await note('marking a favorite', () => press(tab, LABEL('Agregar a favoritas')));
      const isRecipe = `location.pathname.startsWith('/recipes/') && ${LABEL('Editar')}`;
      const isBack = `${isList} && ${card}.getClientRects().length > 0`;
      await note('opening a recipe, first time', () => press(tab, card), isRecipe);
      const back = LABEL('Regresar');
      await note('going back', () => press(tab, back), isBack);
      await note('opening a recipe again', () => press(tab, card), isRecipe);
      const save = LABEL('Guardar receta');
      await note('opening its form, first time', () => press(tab, LABEL('Editar')), save);
      await press(tab, `document.querySelector('input:not([type=file])')`);
      await type(tab, 'x');
      await settle(tab);
      await note(
        'saving the edit',
        () => press(tab, save),
        `!location.pathname.startsWith('/recipes/edit')`,
      );
      await tab.close();
    }
  });
  for (const [step, results] of steps) report(`${name} recipes, ${step}`, results);
  return Object.fromEntries(steps);
}

function measureBytes(files) {
  const rows = [...files].map(([name, file]) => ({ name, ...sizesOf(file) }));
  console.log('\nBytes: as they are, sent (brotli 4), gzip, brotli 11');
  for (const { name, raw, sent, gzip, best } of rows.toSorted((a, b) => b.sent - a.sent)) {
    const numbers = [raw, sent, gzip, best].map((size) => String(size).padStart(9)).join('');
    console.log(`${numbers}  ${name.replace(/^.*\/(?=.)/, '')}`);
  }
  // The scripts of the page itself. A package's part of the sent bytes is by its share of each script.
  const packages = new Map();
  for (const [name, { body, sent }] of files) {
    if (name.endsWith('.js') && files.get('/index.html').body.includes(name)) {
      for (const [owner, raw] of weigh(folder, name, body)) {
        const total = packages.get(owner) ?? { raw: 0, sent: 0 };
        packages.set(owner, {
          raw: total.raw + raw,
          sent: total.sent + (raw * sent.length) / body.length,
        });
      }
    }
  }
  console.log('\nPackages in the first page, in KB: as they are, sent');
  const heaviest = [...packages].toSorted(([, a], [, b]) => b.sent - a.sent).slice(0, 20);
  for (const [name, { raw, sent }] of heaviest) {
    const numbers = [raw, sent].map((size) => String(Math.round(size / 1000)).padStart(6)).join('');
    console.log(`${numbers}  ${name}`);
  }
  return rows;
}

/** One repeat visit under the profiler, which makes it slower: only the proportions count. */
async function measureParts(origin, name) {
  await withDevice(origin, name, async (chrome) => {
    for (let run = 0; run < 2; run++) {
      const tab = await openPhone(chrome);
      await visit(tab, origin);
      await tab.close();
    }
    const tab = await openPhone(chrome);
    await tab.send('Profiler.enable');
    await tab.send('Profiler.setSamplingInterval', { interval: 250 });
    await tab.send('Profiler.start');
    await visit(tab, origin);
    const { profile } = await tab.send('Profiler.stop');
    const { parts, functions } = timeByPart(profile, folder);
    console.log(`\n${name} recipes, where the time of the page goes (ms)`);
    for (const [part, time] of parts) console.log(`  ${part.padEnd(36)} ${Math.round(time)}`);
    console.log('  With all that they call:');
    for (const [part, time] of functions)
      console.log(`  ${String(Math.round(time)).padStart(6)} ${part}`);
    await tab.close();
  });
}

async function measureUnused(origin) {
  await withDevice(origin, '100', async (chrome) => {
    const tab = await openPhone(chrome);
    await tab.send('Profiler.enable');
    await tab.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    await visit(tab, origin);
    const { result } = await tab.send('Profiler.takePreciseCoverage');
    console.log('\nCode at the start, in KB: loaded, and that ran');
    for (const [name, { loaded, ran }] of usedByPackage(result, folder, files).slice(0, 25)) {
      const numbers = [loaded, ran].map((size) => String(Math.round(size / 1000)).padStart(6));
      console.log(`${numbers.join('')}  ${name}`);
    }
  });
}

const files = readSite(folder);
const seeds = new Map();
for (const size of options.only === 'bytes' ? [] : [100, 1000]) {
  seeds.set(String(size), (await savedContent(size)).text);
}
const server = await serveSite(files, seeds);
const origin = `http://127.0.0.1:${server.address().port}`;
const results = { runs, load: loadavg() };
const wants = (part) => options.only === undefined || options.only === part;
try {
  if (wants('bytes')) results.bytes = measureBytes(files);
  if (wants('start')) {
    results.start = {};
    for (const name of options.recipes.split(','))
      results.start[name] = await measureStart(origin, name);
  }
  if (wants('parts')) {
    for (const name of ['100', '1000']) await measureParts(origin, name);
    await measureUnused(origin);
  }
  if (wants('use')) results.use = await measureUse(origin, '1000');
} finally {
  server.closeAllConnections();
  server.close();
}
if (options.json !== undefined) writeFileSync(options.json, JSON.stringify(results));
