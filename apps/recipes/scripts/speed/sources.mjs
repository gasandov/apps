/** Says which package or file each part of the exported JavaScript comes from. Needs `--source-maps`. */
import { Buffer } from 'node:buffer';
import { existsSync, readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { join } from 'node:path';

const PACKAGE = /node_modules\/(?!\.pnpm\/)((?:@[^/]+\/)?[^/]+)/g;

/** `react-dom`, or `src` for the app's own code. */
export function packageOf(source) {
  const last = [...source.matchAll(PACKAGE)].at(-1);
  if (last !== undefined) return last[1];
  return source.includes('/packages/') ? '@apps/shared' : 'src';
}

export function readMap(folder, name) {
  const path = join(folder, `${name}.map`);
  return existsSync(path) ? new SourceMap(JSON.parse(readFileSync(path, 'utf8'))) : undefined;
}

/** The text of a source file, from a map of `readMap`. */
export function textOf({ payload }, source) {
  // Metro may write one map with a section for each part of the script.
  for (const { sources, sourcesContent } of payload.sections?.map(({ map }) => map) ?? [payload]) {
    const text = sourcesContent?.[sources.indexOf(source)];
    if (typeof text === 'string') return text;
  }
  return '';
}

/** Whose code a line of a script is. Each module is one line, so its first known place says it. */
export function ownerOfLine(map, number, line) {
  for (let column = 0; column < Math.min(line.length, 400); column += 20) {
    const entry = map?.findEntry(number, column);
    if (entry?.originalSource !== undefined && entry.generatedLine === number) {
      return packageOf(entry.originalSource);
    }
  }
  return 'other';
}

/** Bytes of a script by package, as they are. */
export function weigh(folder, name, body) {
  const map = readMap(folder, name);
  const weights = new Map();
  for (const [number, line] of body.toString('utf8').split('\n').entries()) {
    const owner = ownerOfLine(map, number, line);
    weights.set(owner, (weights.get(owner) ?? 0) + Buffer.byteLength(line) + 1);
  }
  return weights;
}
