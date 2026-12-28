import { unzipSync, zipSync } from 'fflate';

import { crc32 } from '../zip-format';
import { openZip, readEntry, type ZipEntry } from '../zip-reader';
import { sourceOf, zipOf } from './backup-helpers';

const MB = 1024 ** 2;
const text = (content: string) => new Uint8Array(Buffer.from(content));

async function read(bytes: Uint8Array<ArrayBuffer>, path: string, maxBytes = MB) {
  const source = sourceOf(bytes);
  const entry = (await openZip(source)).entries.get(path);
  return entry && readEntry(source, entry, maxBytes);
}

it('has the checksum that everyone uses', () => {
  expect(crc32(text('123456789'))).toBe(0xcbf43926);
});

it('writes files that another program can unpack', async () => {
  const long = 'Jitomate y ñame. '.repeat(20_000);
  const files = unzipSync(await zipOf({ 'recetas.json': long, 'fotos/ñ.jpg': text('photo') }));
  expect(Buffer.from(files['recetas.json'] ?? []).toString()).toBe(long);
  expect(Buffer.from(files['fotos/ñ.jpg'] ?? []).toString()).toBe('photo');
});

it('reads files that another program packed', async () => {
  const packed = new Uint8Array(zipSync({ 'a.txt': text('hola '.repeat(1000)), 'b/ñ': text('b') }));
  expect(Buffer.from((await read(packed, 'a.txt')) ?? []).toString()).toBe('hola '.repeat(1000));
  expect(Buffer.from((await read(packed, 'b/ñ')) ?? []).toString()).toBe('b');
});

it('finds the files that are whole in a ZIP that was cut', async () => {
  const whole = await zipOf({ 'a.txt': 'first', 'b.txt': 'second' });
  const { entries, isCut } = await openZip(sourceOf(whole.slice(0, whole.length - 30)));
  expect([...entries.keys()]).toEqual(['a.txt', 'b.txt']);
  expect(isCut).toBe(true);
  const start = await openZip(sourceOf(whole.slice(0, 60)));
  expect([...start.entries.keys()]).toEqual(['a.txt']);
});

it('refuses what is not a ZIP', async () => {
  for (const content of ['', 'PK', 'a photo or anything else']) {
    await expect(openZip(sourceOf(text(content)))).rejects.toMatchObject({ problem: 'notZip' });
  }
});

it('notices a single changed bit', async () => {
  const packed = await zipOf({ 'photo.jpg': new Uint8Array(1000).fill(7) });
  packed[500] = 6;
  await expect(read(packed, 'photo.jpg')).rejects.toMatchObject({ problem: 'damaged' });
});

describe('a ZIP made to fill the memory', () => {
  const bomb = () => zipOf({ 'a.txt': '0'.repeat(20 * MB) });

  it('is refused by the size that it says', async () => {
    await expect(read(await bomb(), 'a.txt')).rejects.toMatchObject({ problem: 'tooBig' });
  });

  it('stops being unpacked when it says less than it has', async () => {
    const source = sourceOf(await bomb());
    const { entries } = await openZip(source);
    const lying = [...entries.values()].map((entry): ZipEntry => ({ ...entry, size: 1000 }));
    expect(lying).toHaveLength(1);
    for (const entry of lying) {
      await expect(readEntry(source, entry, MB)).rejects.toMatchObject({ problem: 'damaged' });
    }
  });

  it('is refused if it has too many files', async () => {
    const files = Object.fromEntries(Array.from({ length: 20_001 }, (_file, i) => [`${i}`, 'x']));
    const packed = new Uint8Array(zipSync(mapValues(files), { level: 0 }));
    await expect(openZip(sourceOf(packed))).rejects.toMatchObject({ problem: 'tooBig' });
  });
});

const mapValues = (files: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(files).map(([path, content]) => [path, text(content)]));
