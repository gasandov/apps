/** Serves an exported site as Cloudflare does: compressed, and asking again for every file on each visit. */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/** What Cloudflare compresses, of what the export has. */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};
const OTHER_TYPES = { '.woff2': 'font/woff2', '.png': 'image/png' };

export function brotli(body, quality) {
  return brotliCompressSync(body, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: quality,
      [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
    },
  });
}

/** The headers that the export's `_headers` file, if it has one, gives to an address. */
function readHeaders(folder) {
  const path = join(folder, '_headers');
  const rules = [];
  for (const line of existsSync(path) ? readFileSync(path, 'utf8').split('\n') : []) {
    const [, name, value] = /^\s+([^:]+):\s*(.*)$/.exec(line) ?? [];
    if (name !== undefined) rules.at(-1).headers.push([name, value]);
    else if (line.startsWith('/'))
      rules.push({ start: line.trim().replace(/\*$/, ''), headers: [] });
  }
  return (address) =>
    rules.filter(({ start }) => address.startsWith(start)).flatMap(({ headers }) => headers);
}

/** Every file of the export by its address, with its size in each compression. */
export function readSite(folder) {
  const files = new Map();
  const headersOf = readHeaders(folder);
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile() && extname(path) !== '.map') {
      const body = readFileSync(path);
      const type = TYPES[extname(path)];
      const address = `/${relative(folder, path)}`;
      files.set(address, {
        headers: headersOf(address),
        body,
        type,
        otherType: OTHER_TYPES[extname(path)],
        // Level 4 is what Cloudflare uses for what it compresses as it serves it.
        sent: type === undefined ? body : brotli(body, 4),
        etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`,
      });
    }
  }
  return files;
}

/** The sizes that `docs/speed-baseline.md` compares. */
export function sizesOf({ body, sent, type }) {
  return {
    raw: body.length,
    sent: sent.length,
    gzip: type === undefined ? body.length : gzipSync(body).length,
    best: type === undefined ? body.length : brotli(body, 11).length,
  };
}

/** `seeds` are the saved contents by name, at `/__seed/<name>`. Resolves with the server. */
export async function serveSite(files, seeds) {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname.startsWith('/__seed')) {
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      response.end(seeds.get(pathname.slice('/__seed/'.length)) ?? '');
      return;
    }
    const address = decodeURIComponent(pathname);
    if (/^\/(_expo\/static|assets)\//.test(address) && !files.has(address)) {
      // As `site/worker.ts` does.
      response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    const file =
      files.get(address === '/' ? '/index.html' : address) ??
      files.get(`${address}.html`) ??
      files.get('/index.html');
    // The default headers of static files on Workers.
    response.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    response.setHeader('ETag', file.etag);
    file.headers.forEach(([name, value]) => response.setHeader(name, value));
    if (request.headers['if-none-match'] === file.etag) {
      response.writeHead(304).end();
      return;
    }
    response.setHeader('Content-Type', file.type ?? file.otherType ?? 'application/octet-stream');
    if (file.type !== undefined) {
      response.setHeader('Content-Encoding', 'br');
    }
    response.setHeader('Content-Length', file.sent.length);
    response.end(file.sent);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}
