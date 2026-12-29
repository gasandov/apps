import { act } from 'react';

import { renderHook } from '@/test-utils/render-hook';

import { useFormRows } from '../use-form-rows';

describe('useFormRows', () => {
  it('gives each row its own key, also to two added in the same moment', async () => {
    const { current } = await renderHook(() => useFormRows([true, true]));
    await act(async () => {
      current().add();
      current().add();
    });
    expect(new Set(current().keys).size).toBe(4);
  });

  it('never uses the key of a removed row again, nor whether it was closed', async () => {
    const { current } = await renderHook(() => useFormRows([true, true]));
    const [first, last] = current().keys;
    await act(async () => current().remove(1));
    await act(async () => current().add());
    expect(current().keys[0]).toBe(first);
    expect(current().keys[1]).not.toBe(last);
    expect([current().isOpen(0), current().isOpen(1)]).toEqual([false, true]);
  });

  it('starts again with an open row after the last one is removed', async () => {
    const { current } = await renderHook(() => useFormRows([true]));
    const [only] = current().keys;
    await act(async () => current().remove(0));
    expect(current().keys).toHaveLength(1);
    expect(current().keys[0]).not.toBe(only);
    expect(current().isOpen(0)).toBe(true);
    await act(async () => current().add());
    expect(new Set([only, ...current().keys]).size).toBe(3);
  });
});
