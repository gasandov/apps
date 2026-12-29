import { act, type PropsWithChildren } from 'react';

import type * as AnnouncerFile from '@/components/sync/announcer';

import { createTestRoot } from './react-root';

const mockNow = { isFocused: true };
const mockAnnounce = jest.fn();
const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('expo-router', () => ({ useIsFocused: () => mockNow.isFocused }));
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AccessibilityInfo: { announceForAccessibility: (text: string) => mockAnnounce(text) },
  View: mockInside,
}));
jest.mock('@/components/ui/text', () => ({ Text: mockInside }));

// Not a normal import, which would run before what the mocks above use.
const { Announcer } = jest.requireActual<typeof AnnouncerFile>('@/components/sync/announcer');

it('reads each new text once, only in view, and not the one that it starts with', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createTestRoot();
  const show = (text: string, isFocused = true) => {
    mockNow.isFocused = isFocused;
    return act(async () => root.render(<Announcer key="one" text={text} />));
  };
  await show('a');
  expect(mockAnnounce).not.toHaveBeenCalled();
  await show('b');
  await show('');
  await show('a');
  expect(mockAnnounce.mock.calls).toEqual([['b'], ['a']]);
  await show('c', false);
  await show('c');
  expect(mockAnnounce).toHaveBeenCalledTimes(2); // It isn't new any more.
  await show('d');
  expect(mockAnnounce).toHaveBeenLastCalledWith('d');
  await act(async () => root.unmount());
});
