import type { RecipeImportDraft } from '@apps/shared';
import { act } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ImportResult } from '@/lib/chef/types';
import { takeImportedDraft } from '@/lib/import/import-handoff';
import { renderHook } from '@/test-utils/render-hook';

import { useRecipeImport } from '../use-recipe-import';

jest.mock('@/lib/chef/chef-client', () => ({ chefClient: { importLink: jest.fn() } }));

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
  const { current, unmount } = await renderHook(useRecipeImport);
  const onDraft = jest.fn();
  await act(async () => current().start(REQUEST, onDraft));
  return {
    onDraft,
    state: current,
    leave: unmount,
    answer: (result: ImportResult) => act(async () => answer(result)),
    fail: (error: Error) => act(async () => fail(error)),
  };
}

beforeEach(() => {
  takeImportedDraft();
});

describe('useRecipeImport', () => {
  it('hands over the draft while the user waits', async () => {
    const { onDraft, answer, state } = await startImport();
    expect(state().pending).toBe(true);
    await answer({ status: 'complete', draft: DRAFT, missing: [] });
    expect(onDraft).toHaveBeenCalledTimes(1);
    expect(takeImportedDraft()?.draft.title).toBe('Sopa');
    expect(state().pending).toBe(false);
  });

  it('sends an import once, however many taps', async () => {
    jest
      .mocked(chefClient.importLink)
      .mockClear()
      .mockReturnValue(new Promise(() => undefined));
    const { current } = await renderHook(useRecipeImport);
    const { start } = current();
    await act(async () => {
      start(REQUEST, jest.fn());
      start(REQUEST, jest.fn());
    });
    expect(chefClient.importLink).toHaveBeenCalledTimes(1);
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

  it('cancels an import that was not sent yet when the user leaves', async () => {
    const { leave } = await startImport();
    const signal = jest.mocked(chefClient.importLink).mock.lastCall?.[1];
    expect(signal?.aborted).toBe(false);
    await leave();
    expect(signal?.aborted).toBe(true);
  });
});
