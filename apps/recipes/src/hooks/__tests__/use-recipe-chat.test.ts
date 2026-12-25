import { act } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChatRecipe, ChatReply } from '@/lib/chef/types';
import { createAppStore } from '@/store/create-store';
import { addRecipeMessage, recipeChatFromTable } from '@/store/recipe-chat';
import { useAppStore } from '@/store/store-provider';
import { renderHook } from '@/test-utils/render-hook';

import { useRecipeChat } from '../use-recipe-chat';

jest.mock('@/lib/chef/chef-client', () => ({ chefClient: { recipeChat: jest.fn() } }));
jest.mock('@/store/store-provider', () => ({ useAppStore: jest.fn() }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const RECIPE: ChatRecipe = { title: 'Sopa', servings: 4, ingredients: [], steps: [] };
const recipeChat = jest.mocked(chefClient.recipeChat);

/** Mounts the hook on a new store; CHEF answers when the test says so. */
async function openChat({ question }: { question?: string } = {}) {
  const store = createAppStore();
  jest.mocked(useAppStore).mockReturnValue(store);
  if (question) addRecipeMessage(store, 'r1', { role: 'user', content: question });
  const mount = () => renderHook(() => useRecipeChat('r1', RECIPE, true));
  return {
    ...(await mount()),
    mountAgain: mount,
    messages: () =>
      recipeChatFromTable(store.getTable('recipeMessages'), 'r1').map(({ content }) => content),
  };
}

/** The next request to CHEF, answered by the test. */
function nextRequest() {
  let answer: (reply: ChatReply) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  recipeChat.mockReturnValueOnce(
    new Promise((resolve, reject) => {
      answer = resolve;
      fail = reject;
    }),
  );
  return {
    answer: (reply: string) => act(async () => answer({ reply, remaining: 5 })),
    fail: (error: Error) => act(async () => fail(error)),
  };
}

beforeEach(() => recipeChat.mockReset());

describe('useRecipeChat', () => {
  it('sends once on a double tap', async () => {
    const request = nextRequest();
    const { current, messages } = await openChat();
    await act(async () => {
      current().send('¿Sin horno?');
      current().send('¿Sin horno?');
      current().retry();
    });
    expect(recipeChat).toHaveBeenCalledTimes(1);
    await request.answer('Sí');
    expect(messages()).toEqual(['¿Sin horno?', 'Sí']);
    expect(current()).toMatchObject({ pending: false, error: null, remaining: 5 });
  });

  it('hides a bot check that failed because the sheet closed, and can ask again', async () => {
    const first = nextRequest();
    const { current, rerender, messages } = await openChat();
    await act(async () => current().send('¿Sin horno?'));
    await rerender(() => useRecipeChat('r1', RECIPE, false));
    await first.fail(new ChefApiError('bot_check'));
    await rerender(() => useRecipeChat('r1', RECIPE, true));
    expect(current()).toMatchObject({ pending: false, error: null });

    const second = nextRequest();
    await act(async () => current().retry());
    await second.answer('Sí');
    expect(messages()).toEqual(['¿Sin horno?', 'Sí']);
  });

  it('shows a bot check that failed while the user was looking', async () => {
    const request = nextRequest();
    const { current } = await openChat();
    await act(async () => current().send('¿Sin horno?'));
    await request.fail(new ChefApiError('bot_check'));
    expect(current().error).toBe('bot_check');
  });

  it('is still pending when the user comes back, and does not send the question again', async () => {
    const request = nextRequest();
    const { current, unmount, mountAgain, messages } = await openChat();
    await act(async () => current().send('¿Sin horno?'));
    await unmount();

    const back = await mountAgain();
    expect(back.current().pending).toBe(true);
    await act(async () => back.current().retry());
    expect(recipeChat).toHaveBeenCalledTimes(1);
    await request.answer('Sí');
    expect(back.current().pending).toBe(false);
    expect(messages()).toEqual(['¿Sin horno?', 'Sí']);
  });

  it('can ask again a question left without an answer when the app closed, but only once', async () => {
    const request = nextRequest();
    const { current, messages } = await openChat({ question: '¿Sin horno?' });
    expect(current().pending).toBe(false);
    await act(async () => current().retry());
    await request.answer('Sí');
    await act(async () => current().retry());
    expect(recipeChat).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual(['¿Sin horno?', 'Sí']);
  });
});
