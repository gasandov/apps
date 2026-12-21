import { manualEntryStart } from '../manual-entry';

describe('manualEntryStart', () => {
  it('keeps the post link and its network in an otherwise empty form', () => {
    const { draft, sourceType } = manualEntryStart(' https://www.instagram.com/reel/abc/ ');
    expect(draft.sourceUrl).toBe('https://www.instagram.com/reel/abc/');
    expect(draft.title).toBe('');
    expect(sourceType).toBe('instagram');
  });

  it('starts blank without a link', () => {
    expect(manualEntryStart(undefined)).toMatchObject({
      draft: { sourceUrl: '' },
      sourceType: 'manual',
    });
    expect(manualEntryStart('').sourceType).toBe('manual');
  });
});
