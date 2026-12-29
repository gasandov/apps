import type { IngredientDraft, RecipeDraft } from '../../recipe-draft';
import type * as Handoff from '../import-handoff';

jest.mock('../waiting-draft', () => jest.requireActual('../waiting-draft.web'));

const KEY = 'recipes-imported-draft';
/** This tab's storage. Loading the page again keeps it. */
const kept = new Map<string, string>();
let isBlocked = false;
let isFull = false;

/** The app after loading the page: nothing in memory. */
function loadPage(): typeof Handoff {
  jest.resetModules();
  return jest.requireActual<typeof Handoff>('../import-handoff');
}

/** With every field, so that a new one has to be added here, and then read from the tab. */
const RICE: Required<IngredientDraft> = {
  quantity: '½',
  unit: 'cup',
  name: 'arroz',
  note: '',
  toTaste: false,
  fixed: true,
};
const wholeDraft = (title: string): Required<RecipeDraft> => ({
  title,
  description: '',
  notes: 'Sirve con limón.',
  cuisine: '',
  course: '',
  baseServings: '4',
  prepMinutes: '10',
  cookMinutes: '',
  sourceUrl: 'https://x.test/p',
  photoUri: '',
  ingredients: [RICE, { quantity: '', unit: null, name: 'sal', note: 'al gusto', toTaste: true }],
  steps: ['Cocer', 'Servir'],
});
const draftOf = (title: string): Handoff.ImportedDraft => ({
  draft: wholeDraft(title),
  missing: ['servings'],
  sourceType: 'voice',
});

beforeEach(() => {
  kept.clear();
  isBlocked = false;
  isFull = false;
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      if (isBlocked) throw new Error('Blocked');
      return {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem(key: string, value: string) {
          if (isFull) throw new Error('Full');
          kept.set(key, value);
        },
        removeItem: (key: string) => void kept.delete(key),
      };
    },
  });
});
afterAll(() => void Reflect.deleteProperty(globalThis, 'sessionStorage'));

test('a draft that no form got is there, whole, after loading the page again', () => {
  loadPage().setImportedDraft(draftOf('Sopa'));
  loadPage();
  const page = loadPage();
  expect(page.peekImportedDraft()).toEqual(draftOf('Sopa'));
  expect(page.peekImportedDraft()).toBe(page.peekImportedDraft());
  expect(page.takeImportedDraft()).toEqual(draftOf('Sopa'));
});

test.each([
  ['before', false],
  ['after', true],
])('a draft that the form got %s loading the page again never comes back', (_name, again) => {
  let page = loadPage();
  page.setImportedDraft(draftOf('Sopa'));
  if (again) page = loadPage();
  page.peekImportedDraft();
  page.takeImportedDraft();
  expect(page.peekImportedDraft()).toBeUndefined();
  expect(loadPage().peekImportedDraft()).toBeUndefined();
  expect(kept.size).toBe(0);
});

test('a draft that breaks the form is not there after loading the page again', () => {
  const page = loadPage();
  page.setImportedDraft(draftOf('Sopa'));
  // The form asks for it and fails, so it never takes it.
  page.peekImportedDraft();
  expect(loadPage().peekImportedDraft()).toBeUndefined();
});

test('a new draft takes the place of one that was waiting', () => {
  loadPage().setImportedDraft(draftOf('Sopa'));
  loadPage().setImportedDraft(draftOf('Flan'));
  expect(loadPage().takeImportedDraft()?.draft.title).toBe('Flan');
});

test('with the storage full, it waits in memory, and an older one does not come back', () => {
  const page = loadPage();
  page.setImportedDraft(draftOf('Sopa'));
  isFull = true;
  page.setImportedDraft(draftOf('Flan'));
  expect(page.peekImportedDraft()?.draft.title).toBe('Flan');
  expect(loadPage().peekImportedDraft()).toBeUndefined();
});

test('with the storage blocked, it waits in memory', () => {
  isBlocked = true;
  const page = loadPage();
  expect(page.peekImportedDraft()).toBeUndefined();
  page.setImportedDraft(draftOf('Sopa'));
  expect(page.takeImportedDraft()?.draft.title).toBe('Sopa');
  expect(page.peekImportedDraft()).toBeUndefined();
});

test.each(['', 'null', '[]', '{"draft":3}', '{"draft"'])('ignores %j', (text) => {
  kept.set(KEY, text);
  expect(loadPage().peekImportedDraft()).toBeUndefined();
});

test('from another version of the app, keeps what it understands', () => {
  const { draft } = draftOf('Sopa');
  const other = {
    draft: {
      title: 'Sopa',
      baseServings: 6,
      photoUri: 'blob:gone',
      servings: 'new',
      ingredients: [{ name: 'arroz', unit: 'furlong' }, 'sal'],
      steps: ['Cocer', { text: 'Servir' }],
    },
    missing: ['steps', 'color'],
    sourceType: 'fax',
  };
  kept.set(KEY, JSON.stringify(other));
  expect(loadPage().peekImportedDraft()).toEqual({
    draft: {
      ...draft,
      notes: '',
      prepMinutes: '',
      sourceUrl: '',
      ingredients: [{ quantity: '', unit: null, name: 'arroz', note: '', toTaste: false }],
      steps: ['Cocer'],
    },
    missing: ['steps'],
    sourceType: 'manual',
  });
});

test('phones keep it only in memory', () => {
  const { waitingDraft } =
    jest.requireActual<typeof import('../waiting-draft')>('../waiting-draft.ts');
  waitingDraft.write('text');
  expect(waitingDraft.read()).toBeNull();
  expect(kept.size).toBe(0);
});
