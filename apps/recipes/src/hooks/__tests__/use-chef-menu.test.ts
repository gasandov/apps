import { act } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { MenuReply, MenuRequest } from '@/lib/chef/types';
import { renderHook } from '@/test-utils/render-hook';

import { useChefMenu } from '../use-chef-menu';

jest.mock('@/lib/chef/chef-client', () => ({ chefClient: { menu: jest.fn() } }));

const REQUEST: MenuRequest = {
  recipes: [],
  preferences: {
    days: [0],
    meals: ['lunch'],
    servings: 4,
    cuisines: [],
    restrictions: [],
    note: '',
  },
};
const plan = (note: string): MenuReply => ({
  items: [{ day: 0, meal: 'lunch', recipeId: 'r1', servings: 4 }],
  note,
  repeated: [],
});

/** The next request to CHEF, answered by the test. */
function nextRequest() {
  let answer: (reply: MenuReply) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  jest.mocked(chefClient.menu).mockReturnValueOnce(
    new Promise((resolve, reject) => {
      answer = resolve;
      fail = reject;
    }),
  );
  return {
    answer: (note: string) => act(async () => answer(plan(note))),
    fail: (error: Error) => act(async () => fail(error)),
  };
}

describe('useChefMenu', () => {
  it('ignores a plan that arrives after the window closed, even while a new one is made', async () => {
    const closed = nextRequest();
    const { current } = await renderHook(useChefMenu);
    await act(async () => current().generate(REQUEST));
    await act(async () => current().reset());
    expect(current().pending).toBe(false);

    const next = nextRequest();
    await act(async () => current().generate(REQUEST));
    await closed.answer('viejo');
    expect(current()).toMatchObject({ pending: true, reply: null });
    await next.answer('nuevo');
    expect(current()).toMatchObject({ pending: false, reply: { note: 'nuevo' } });
  });

  it('ignores an error that arrives after the window closed, but not before', async () => {
    const closed = nextRequest();
    const { current } = await renderHook(useChefMenu);
    await act(async () => current().generate(REQUEST));
    await act(async () => current().reset());
    await closed.fail(new ChefApiError('bot_check'));
    expect(current()).toMatchObject({ pending: false, error: null });

    const open = nextRequest();
    await act(async () => current().generate(REQUEST));
    await open.fail(new ChefApiError('bot_check'));
    expect(current().error).toBe('bot_check');
  });

  it('asks once if it is pressed twice in the same moment, as each uses one of the day', async () => {
    const menu = jest.mocked(chefClient.menu).mockClear();
    const only = nextRequest();
    const { current } = await renderHook(useChefMenu);
    await act(async () => {
      current().generate(REQUEST);
      current().generate(REQUEST);
    });
    expect(menu).toHaveBeenCalledTimes(1);
    await only.answer('listo');
    expect(current()).toMatchObject({ pending: false, reply: { note: 'listo' } });

    const again = nextRequest();
    await act(async () => current().generate(REQUEST));
    await again.fail(new ChefApiError('offline'));
    expect(current()).toMatchObject({ pending: false, error: 'offline' });
    nextRequest();
    await act(async () => current().generate(REQUEST));
    expect(menu).toHaveBeenCalledTimes(3);
  });
});
