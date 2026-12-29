import { act } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import { renderHook } from '@/test-utils/render-hook';

import { useChefCook } from '../use-chef-cook';

jest.mock('@/lib/chef/chef-client', () => ({ chefClient: { cook: jest.fn() } }));

const REQUEST = { have: ['arroz'], recipes: [] };

it('asks once if it is pressed twice in the same moment, as each uses one of the day', async () => {
  const cook = jest.mocked(chefClient.cook);
  const { promise, reject } = Promise.withResolvers<never>();
  cook.mockReturnValue(promise);
  const { current } = await renderHook(useChefCook);
  await act(async () => {
    current().ask(REQUEST);
    current().ask(REQUEST);
  });
  expect(cook).toHaveBeenCalledTimes(1);
  expect(current().pending).toBe(true);
  await act(async () => reject(new ChefApiError('offline')));
  expect(current()).toMatchObject({ pending: false, error: 'offline' });
  await act(async () => current().ask(REQUEST));
  expect(cook).toHaveBeenCalledTimes(2);
});
