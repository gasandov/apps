/** Where the time of a visit goes, from Chrome's profiler, and which code of the scripts never runs. */
import { ownerOfLine, packageOf, readMap, textOf } from './sources.mjs';

/** From a profile: calls `onSample(stack, milliseconds)`, the stack from the running function up. */
function eachSample({ nodes, samples, timeDeltas }, onSample) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    node.children?.forEach((id) => (byId.get(id).parent = node));
  }
  samples.forEach((id, index) => {
    const stack = [];
    for (let node = byId.get(id); node !== undefined; node = node.parent)
      stack.push(node.callFrame);
    onSample(stack, (timeDeltas[index + 1] ?? 0) / 1000);
  });
}

/** The name of the function that a line of the app is in, as its own name is lost in the build. */
function nameAt(text, line) {
  for (const code of text.split('\n').slice(0, line).reverse()) {
    const name = /^(?:export )?(?:default )?(?:async )?(?:function|const) (\w+)/.exec(code)?.[1];
    if (name !== undefined) return name;
  }
  return '';
}

/** Finds the source file of each function of the site's scripts, and its name if it is the app's. */
function sourceFinder(folder) {
  const maps = new Map();
  const found = new Map();
  function find({ url, lineNumber, columnNumber }) {
    if (!url.startsWith('http')) return undefined;
    const { pathname } = new URL(url);
    if (!maps.has(pathname)) maps.set(pathname, readMap(folder, pathname));
    const map = maps.get(pathname);
    const { originalSource: source, originalLine } = map?.findEntry(lineNumber, columnNumber) ?? {};
    if (source === undefined) return undefined;
    const isOurs = packageOf(source) === 'src';
    const text = isOurs ? textOf(map, source) : '';
    return { source, isOurs, name: nameAt(text, originalLine + 1) };
  }
  return (frame) => {
    const key = `${frame.url}:${frame.lineNumber}:${frame.columnNumber}`;
    if (!found.has(key)) found.set(key, find(frame));
    return found.get(key);
  };
}

const TINYBASE = /node_modules\/tinybase\//;
const REACT = /node_modules\/react-dom\//;

/**
 * Which part of the start the source files of a stack belong to. What TinyBase does while React
 * renders is copying tables for the hooks that read them; the rest of it is loading the store.
 */
function partOf(frames) {
  const has = (file) => frames.some(({ source }) => file.test(source));
  if (frames.some(({ name }) => name === 'parseContent' || name === 'restoreDeleted')) {
    return 'taking the saved text apart';
  }
  if (has(REACT)) {
    return has(TINYBASE) ? 'copying tables for the screens' : 'React and the screens';
  }
  if (has(TINYBASE) || has(/src\/store\//)) return 'building the store';
  return has(/metro-runtime/) ? 'running the scripts' : 'other';
}

const NATIVE_PARTS = new Map([
  ['(garbage collector)', 'collecting garbage'],
  ['(program)', 'the browser itself'],
]);

/** Milliseconds of each part, and of each function of the app with all that it calls. */
export function timeByPart(profile, folder) {
  const find = sourceFinder(folder);
  const parts = new Map();
  const functions = new Map();
  const add = (map, name, time) => map.set(name, (map.get(name) ?? 0) + time);
  eachSample(profile, (stack, time) => {
    const [{ functionName }] = stack;
    if (functionName === '(idle)') return;
    const frames = stack.map(find).filter((frame) => frame !== undefined);
    add(parts, NATIVE_PARTS.get(functionName) ?? partOf(frames), time);
    const ours = frames.filter(({ isOurs }) => isOurs);
    const names = ours.map(({ source, name }) => `${source.replace(/^.*\/src\//, '')} ${name}`);
    new Set(names).forEach((name) => add(functions, name, time));
  });
  const sorted = (map) => [...map].sort((a, b) => b[1] - a[1]);
  return { parts: sorted(parts), functions: sorted(functions).slice(0, 20) };
}

/** For each package, how many characters of its code were loaded and how many ran. */
export function usedByPackage(coverage, folder, files) {
  const used = new Map();
  for (const { url, functions } of coverage) {
    const { pathname } = url.startsWith('http') ? new URL(url) : { pathname: '' };
    const file = files.get(pathname);
    if (file === undefined || !pathname.endsWith('.js')) continue;
    const text = file.body.toString('utf8');
    // Ranges come from the outside in, so the last one to cover a character says if it ran.
    const ran = new Uint8Array(text.length);
    for (const { ranges } of functions) {
      for (const { startOffset, endOffset, count } of ranges) {
        ran.fill(count > 0 ? 1 : 0, startOffset, endOffset);
      }
    }
    const map = readMap(folder, pathname);
    let start = 0;
    for (const [number, line] of text.split('\n').entries()) {
      const owner = ownerOfLine(map, number, line);
      const total = used.get(owner) ?? { loaded: 0, ran: 0 };
      total.loaded += line.length;
      for (let index = start; index < start + line.length; index++) total.ran += ran[index];
      used.set(owner, total);
      start += line.length + 1;
    }
  }
  return [...used].sort((a, b) => b[1].loaded - b[1].ran - (a[1].loaded - a[1].ran));
}
