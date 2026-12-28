import { unzipSync, zipSync } from 'fflate';

import { randomFrom } from '@/store/__tests__/helpers';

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

it('has the same checksum as the simple way, for any length', () => {
  const simple = (bytes: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) {
        crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const random = randomFrom(1);
  for (let length = 0; length < 300; length++) {
    // Not from the start of its memory, as a part of a file.
    const bytes = Uint8Array.from({ length: length + 1 }, () => random(256)).subarray(1);
    expect(crc32(bytes)).toBe(simple(bytes));
  }
});

it('writes the date as a ZIP has it', async () => {
  const day = new DataView((await zipOf({ a: 'x' })).buffer).getUint16(12, true);
  expect([(day >> 9) + 1980, (day >> 5) & 15, day & 31]).toEqual([2026, 12, 27]);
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

it('finds the files by itself if the list of files is said to be past the end', async () => {
  const packed = await zipOf({ 'a.txt': 'first' });
  new DataView(packed.buffer).setUint32(packed.length - 6, packed.length, true);
  const { entries, isCut } = await openZip(sourceOf(packed));
  expect([...entries.keys()]).toEqual(['a.txt']);
  expect(isCut).toBe(true);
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
