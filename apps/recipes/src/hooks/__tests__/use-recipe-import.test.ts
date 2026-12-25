import type { RecipeImportDraft } from '@apps/shared';
import { act, createElement } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ImportResult } from '@/lib/chef/types';
import { takeImportedDraft } from '@/lib/import/import-handoff';

import { useRecipeImport, type RecipeImport } from '../use-recipe-import';

jest.mock('@/lib/chef/chef-client', () => ({ chefClient: { importLink: jest.fn() } }));

// Not a normal import: react-dom has no types here.
const { createRoot } = jest.requireActual('react-dom/client');

const DRAFT: RecipeImportDraft = {
  title: 'Sopa',
  servings: null,
  prepMinutes: null,
  cookMinutes: null,
  ingredients: [],
  steps: ['Cocer'],
  notes: '',
};
const REQUEST = { kind: 'link', url: 'https://example.com/post' } as const;

/**
 * What React needs from a page to mount a component that draws nothing. The app's Jest preset
 * can't run in jsdom, and there is no React testing library here.
 */
function fakeContainer() {
  const document = {
    nodeType: 9,
    addEventListener: () => undefined,
    defaultView: { HTMLIFrameElement: class {} },
  };
  return {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    ownerDocument: document,
    addEventListener: () => undefined,
  };
}

/** A screen that uses the hook, with an import whose answer the test decides. */
async function startImport() {
  let answer: (result: ImportResult) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  jest.mocked(chefClient.importLink).mockReturnValue(
    new Promise((resolve, reject) => {
      answer = resolve;
      fail = reject;
    }),
  );
  const states: RecipeImport[] = [];
  function Screen() {
    states.push(useRecipeImport());
    return null;
  }
  const root = createRoot(fakeContainer());
  await act(async () => root.render(createElement(Screen)));
  const onDraft = jest.fn();
  await act(async () => states.at(-1)?.start(REQUEST, onDraft));
  return {
    onDraft,
    state: () => states.at(-1),
    leave: () => act(async () => root.unmount()),
    answer: (result: ImportResult) => act(async () => answer(result)),
    fail: (error: Error) => act(async () => fail(error)),
  };
}

beforeEach(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  takeImportedDraft();
});

describe('useRecipeImport', () => {
  it('hands over the draft while the user waits', async () => {
    const { onDraft, answer, state } = await startImport();
    expect(state()?.pending).toBe(true);
    await answer({ status: 'complete', draft: DRAFT, missing: [] });
    expect(onDraft).toHaveBeenCalledTimes(1);
    expect(takeImportedDraft()?.draft.title).toBe('Sopa');
    expect(state()?.pending).toBe(false);
  });

  it('shows why an import failed', async () => {
    const { fail, state } = await startImport();
    await fail(new ChefApiError('offline'));
    expect(state()).toMatchObject({ pending: false, error: 'offline' });
  });

  it('drops a draft that arrives after the user left', async () => {
    const { onDraft, answer, leave } = await startImport();
    await leave();
    await answer({ status: 'complete', draft: DRAFT, missing: [] });
    expect(onDraft).not.toHaveBeenCalled();
    expect(takeImportedDraft()).toBeUndefined();
  });
});
