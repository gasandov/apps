import {
  cleanPostUrl,
  IMPORT_AUDIO_TYPES,
  MAX_IMPORT_AUDIO_BYTES,
  MAX_VOICE_SECONDS,
  SOURCE_TYPES,
  type RecipeImportDraft,
} from '@apps/shared';

import { parseImportResult } from '../../chef/parse-reply';
import { recipeDraftFromImport } from '../draft-from-import';
import { peekImportedDraft, setImportedDraft, takeImportedDraft } from '../import-handoff';
import { fileProblem } from '../import-file';
import { fieldsToReview } from '../review';
import { sourceTypeFromUrl } from '../source-type';

const DRAFT: RecipeImportDraft = {
  title: 'Sopa',
  servings: null,
  prepMinutes: 10,
  cookMinutes: null,
  ingredients: [
    { quantity: 0.5, unit: 'cup', name: 'arroz', note: '' },
    { quantity: null, unit: null, name: 'sal', note: 'al gusto' },
  ],
  steps: ['Cocer'],
  notes: 'Sirve con limón.',
};

describe('recipeDraftFromImport', () => {
  it('fills the form fields and keeps the link', () => {
    const draft = recipeDraftFromImport(DRAFT, 'https://x.test/p');
    expect(draft).toMatchObject({
      title: 'Sopa',
      baseServings: '4',
      prepMinutes: '10',
      cookMinutes: '',
      sourceUrl: 'https://x.test/p',
      steps: ['Cocer'],
    });
    expect(draft.ingredients[0]).toMatchObject({ unit: 'cup', name: 'arroz' });
    expect(draft.ingredients[1]).toMatchObject({ quantity: '', note: 'al gusto' });
  });

  it('keeps one empty row when the draft has no ingredients or steps', () => {
    const draft = recipeDraftFromImport({ ...DRAFT, ingredients: [], steps: [] }, 'https://x.test');
    expect(draft.ingredients).toHaveLength(1);
    expect(draft.steps).toEqual(['']);
  });
});

describe('fileProblem', () => {
  it('accepts allowed types within the cap', () => {
    expect(fileProblem('image', 'image/png', 1000)).toBeUndefined();
    expect(fileProblem('video', 'video/quicktime', 25 * 1024 * 1024)).toBeUndefined();
  });

  it('rejects other types and oversize files', () => {
    expect(fileProblem('image', 'image/gif', 10)).toBe('type');
    expect(fileProblem('image', 'image/png', 5 * 1024 * 1024 + 1)).toBe('too_big');
    expect(fileProblem('video', '', 10)).toBe('type');
  });
});

describe('cleanPostUrl', () => {
  it('trims http(s) links and rejects the rest', () => {
    expect(cleanPostUrl(' https://a.test/x ')).toBe('https://a.test/x');
    expect(cleanPostUrl('ftp://a.test')).toBeNull();
    expect(cleanPostUrl('hola')).toBeNull();
    expect(cleanPostUrl('')).toBeNull();
  });
});

describe('import handoff', () => {
  it('hands the draft over once', () => {
    const imported = {
      draft: recipeDraftFromImport(DRAFT, 'https://x.test'),
      missing: ['servings' as const],
      sourceType: 'manual' as const,
    };
    setImportedDraft(imported);
    expect(peekImportedDraft()).toBe(imported);
    expect(takeImportedDraft()).toBe(imported);
    expect(takeImportedDraft()).toBeUndefined();
    expect(peekImportedDraft()).toBeUndefined();
  });
});

describe('parseImportResult', () => {
  it('reads complete, partial and none replies', () => {
    expect(parseImportResult({ status: 'none', draft: null, missing: [] })?.status).toBe('none');
    const partial = parseImportResult({
      status: 'partial',
      draft: DRAFT,
      missing: ['servings', 'x'],
    });
    expect(partial).toMatchObject({ status: 'partial', missing: ['servings'] });
    expect(parseImportResult({ status: 'complete', draft: DRAFT, missing: [] })?.status).toBe(
      'complete',
    );
  });

  it('rejects malformed bodies', () => {
    expect(parseImportResult(null)).toBeUndefined();
    expect(parseImportResult({ status: 'complete', draft: { title: 1 } })).toBeUndefined();
    expect(parseImportResult({ status: 'other', draft: DRAFT })).toBeUndefined();
    const badUnit = { ...DRAFT, ingredients: [{ quantity: 1, unit: 'zzz', name: 'a', note: '' }] };
    expect(parseImportResult({ status: 'complete', draft: badUnit })).toBeUndefined();
  });
});

describe('sourceTypeFromUrl', () => {
  it.each([
    ['https://www.instagram.com/reel/abc/', 'instagram'],
    ['https://instagr.am/p/abc', 'instagram'],
    ['https://m.facebook.com/watch?v=1', 'facebook'],
    ['https://fb.watch/xyz', 'facebook'],
    ['https://example.com/receta', 'manual'],
    ['https://notinstagram.com/x', 'manual'],
    ['', 'manual'],
  ])('%s -> %s', (url, expected) => {
    expect(sourceTypeFromUrl(url)).toBe(expected);
  });
});

describe('fieldsToReview', () => {
  const initial = recipeDraftFromImport({ ...DRAFT, title: '', steps: [] }, '');

  it('keeps flagged fields that are still empty or untouched', () => {
    expect(fieldsToReview(initial, initial, ['title', 'servings', 'steps'])).toEqual([
      'title',
      'servings',
      'steps',
    ]);
  });

  it('clears a field once the user fills it or changes servings', () => {
    const edited = { ...initial, title: 'Sopa', baseServings: '6', steps: ['Cocer'] };
    expect(fieldsToReview(edited, initial, ['title', 'servings', 'steps'])).toEqual([]);
  });

  it('ignores fields the import did not flag', () => {
    expect(fieldsToReview(initial, initial, [])).toEqual([]);
  });
});

describe('voice limits and source types', () => {
  it('limits a dictation to 5 minutes and a recording to 10 MB', () => {
    expect(MAX_VOICE_SECONDS).toBe(300);
    expect(MAX_IMPORT_AUDIO_BYTES).toBe(10 * 1024 * 1024);
  });

  it('accepts m4a, mp4, webm, wav and mp3 audio', () => {
    expect(IMPORT_AUDIO_TYPES).toEqual(
      expect.arrayContaining(['audio/mp4', 'audio/webm', 'audio/wav', 'audio/mpeg']),
    );
  });

  it('knows the voice source type', () => {
    expect(SOURCE_TYPES).toContain('voice');
    expect(sourceTypeFromUrl('')).toBe('manual');
  });
});
