import { act, type PropsWithChildren } from 'react';

import { ScreenError } from '@/components/load-error';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';

/** What is on screen. */
const mockScreen = { texts: [] as string[], buttons: 0 };
const mockNetwork = { isOnline: true, tell: () => undefined as void };

function mockInside({ children }: PropsWithChildren) {
  return children;
}
function mockText({ children }: Readonly<{ children: string }>) {
  mockScreen.texts.push(children);
  return null;
}
jest.mock('react-native', () => ({ View: mockInside }));
jest.mock('@/components/ui/heading', () => ({ Heading: mockText }));
jest.mock('@/components/ui/text', () => ({ Text: mockText }));
jest.mock('@/components/ui/button', () => ({
  Button({ children }: PropsWithChildren) {
    mockScreen.buttons += 1;
    return children;
  },
  ButtonText: () => null,
}));
jest.mock('@/sync/online', () => ({
  isOnline: () => mockNetwork.isOnline,
  watchIsOnline(onChange: () => void) {
    mockNetwork.tell = onChange;
    return () => undefined;
  },
}));

it('offers to load again only while there is a connection', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createTestRoot();
  const change = async (isOnline: boolean) => {
    Object.assign(mockScreen, { texts: [], buttons: 0 });
    mockNetwork.isOnline = isOnline;
    await act(async () => mockNetwork.tell());
  };
  mockNetwork.isOnline = false;
  await act(async () => root.render(<ScreenError />));
  expect(mockScreen).toEqual({
    texts: [es.loadError.screenTitle, es.loadError.offline],
    buttons: 0,
  });
  await change(true);
  expect(mockScreen).toEqual({
    texts: [es.loadError.screenTitle, es.loadError.message],
    buttons: 1,
  });
  await change(false);
  expect(mockScreen.buttons).toBe(0);
  await act(async () => root.unmount());
});
