import { installGlobals } from '@/test-utils/fake-indexed-db';

import { createPickedFile } from '../picked-file';
import { createBackupTarget, pickBackupFile } from '../backup-file.web';
import { sourceOf } from './backup-helpers';

jest.mock('@/lib/uuid', () => ({}));

const BYTES = new Uint8Array([1, 2, 3, 4]);

describe('a picked file', () => {
  function pick() {
    const calls: string[] = [];
    const source = {
      ...sourceOf(BYTES),
      async read(start: number, length: number) {
        calls.push(`read ${start}`);
        await Promise.resolve();
        calls.push(`done ${start}`);
        return BYTES.slice(start, start + length);
      },
    };
    return { calls, file: createPickedFile('a.zip', source, () => calls.push('free')) };
  }

  it('reads one part at a time, and is freed once the last one is read', async () => {
    const { calls, file } = pick();
    const reads = [file.read(0, 2), file.read(2, 2)];
    file.close();
    expect(await Promise.all(reads)).toEqual([BYTES.slice(0, 2), BYTES.slice(2)]);
    await Promise.resolve();
    expect(calls).toEqual(['read 0', 'done 0', 'read 2', 'done 2', 'free']);
  });

  it('never touches the file after it is closed, nor frees it twice', async () => {
    const { calls, file } = pick();
    file.close();
    file.close();
    await expect(file.read(0, 1)).rejects.toThrow('closed');
    expect(calls).toEqual(['free']);
  });
});

describe('on web', () => {
  type Listener = () => void;

  class FakeElement {
    files: unknown[] = [];
    accept?: string;
    hidden = false;
    href = '';
    readonly listeners = new Map<string, Listener>();
    constructor(
      readonly remove: () => void,
      readonly click: () => void,
    ) {}
    addEventListener = (name: string, listener: Listener) => this.listeners.set(name, listener);
  }

  /** The part of a page that this needs. `press` is what the browser does when something is clicked. */
  function openPage(press: (element: FakeElement) => void) {
    const inPage = new Set<FakeElement>();
    const createElement = () => {
      const element: FakeElement = new FakeElement(
        () => inPage.delete(element),
        () => press(element),
      );
      return element;
    };
    const urls = new Set<string>();
    let made = 0;
    const restore = installGlobals({
      document: {
        createElement,
        body: { append: (element: FakeElement) => inPage.add(element) },
      },
      URL: {
        createObjectURL: () => {
          const url = `blob:${++made}`;
          urls.add(url);
          return url;
        },
        revokeObjectURL: (url: string) => urls.delete(url),
      },
    });
    return { inPage, urls, restore };
  }

  it('picks a file of any type with an input that is in the page only meanwhile', async () => {
    const seen: unknown[] = [];
    const page = openPage((input) => {
      seen.push(page.inPage.has(input), input.hidden, input.accept);
      input.files = [new File([BYTES], 'copia')];
      input.listeners.get('change')?.();
    });
    const file = await pickBackupFile();
    page.restore();
    expect(seen).toEqual([true, true, undefined]);
    expect(page.inPage.size).toBe(0);
    expect(file).toMatchObject({ name: 'copia', size: 4 });
    expect(await file?.read(1, 2)).toEqual(BYTES.slice(1, 3));
    file?.close();
    await expect(file?.read(1, 2)).rejects.toThrow('closed');
  });

  it('gives nothing if the person closes the picker', async () => {
    const page = openPage((input) => input.listeners.get('cancel')?.());
    expect(await pickBackupFile()).toBeUndefined();
    page.restore();
    expect(page.inPage.size).toBe(0);
  });

  it('keeps the download until the next backup is made', async () => {
    const downloads: string[] = [];
    const page = openPage((link) => downloads.push(link.href));
    const first = await createBackupTarget('a.zip').finish();
    await first.share();
    await first.share();
    expect(downloads).toEqual(['blob:1', 'blob:1']);
    expect([...page.urls]).toEqual(['blob:1']);

    const next = createBackupTarget('b.zip');
    expect([...page.urls]).toEqual([]);
    await (await next.finish()).share();
    expect([...page.urls]).toEqual(['blob:2']);
    page.restore();
  });
});
