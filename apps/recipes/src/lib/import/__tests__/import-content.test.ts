import { EMPTY_IMPORT, importRequest, withSource, type ImportContent } from '../import-content';

const file = { uri: 'file:///a.png', name: 'a.png', mimeType: 'image/png' };
const FULL: ImportContent = { source: 'link', url: 'https://x.test/p', text: 'Sopa', file };

describe('importRequest', () => {
  it('has nothing to send at first', () => {
    expect(importRequest(EMPTY_IMPORT)).toBeUndefined();
  });

  it('sends only what each source uses', () => {
    const { url, text } = FULL;
    expect(importRequest(FULL)).toEqual({ kind: 'link', url });
    expect(importRequest({ ...FULL, source: 'text' })).toEqual({ kind: 'text', url, text });
    expect(importRequest({ ...FULL, source: 'image' })).toEqual({ kind: 'image', url, file });
    expect(importRequest({ ...FULL, source: 'video' })).toEqual({
      kind: 'video',
      url,
      file,
      caption: text,
    });
  });

  it('needs the part each source is about, not the optional link', () => {
    expect(importRequest({ ...FULL, url: '  ' })).toBeUndefined();
    expect(importRequest({ ...FULL, source: 'text', text: ' \n' })).toBeUndefined();
    expect(importRequest({ ...FULL, source: 'image', file: null })).toBeUndefined();
    expect(importRequest({ ...FULL, source: 'video', file: null })).toBeUndefined();
    expect(importRequest({ ...FULL, source: 'text', url: '' })).toBeDefined();
  });
});

describe('withSource', () => {
  it('keeps the link and the text, but not the file', () => {
    expect(withSource(FULL, 'video')).toEqual({ ...FULL, source: 'video', file: null });
  });
});
