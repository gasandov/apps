import { act, type PropsWithChildren } from 'react';

import type * as Dialog from '@/components/app-dialog';
import { createTestRoot } from '@/components/sync/__tests__/react-root';

const mockSize = { height: 568, fontScale: 1 };
const mockPlatform = { OS: 'web' };
const mockFooter = <></>;
/** Whether the part that scrolls has the footer. */
const mockBody: { hasFooter?: boolean } = {};

jest.mock('@/hooks/use-font-scale', () => ({ useFontScale: () => mockSize.fontScale }));
const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('react-native', () => ({
  Platform: mockPlatform,
  Modal: mockInside,
  View: mockInside,
  KeyboardAvoidingView: mockInside,
  ScrollView({ children }: PropsWithChildren) {
    mockBody.hasFooter = [children].flat(2).includes(mockFooter);
    return null;
  },
  useWindowDimensions: () => ({ height: mockSize.height, fontScale: 1 }),
}));
jest.mock('@/components/dialog-backdrop', () => ({ DialogBackdrop: () => null }));
jest.mock('@/components/icon', () => ({ Icon: () => null }));
jest.mock('@/components/ui/button', () => ({ Button: () => null }));
jest.mock('@/components/ui/heading', () => ({ Heading: () => null }));
jest.mock('@/components/ui/hstack', () => ({ HStack: () => null }));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/lib/focus-on', () => ({ focusOn: () => undefined }));

// Not a normal import, which would run before what the mocks above use.
const { AppDialog } = jest.requireActual<typeof Dialog>('@/components/app-dialog');

it.each([
  ['stays in view', 1, false],
  ['scrolls with the body when large text leaves no room', 2, true],
])('its footer %s', async (_name, fontScale, hasFooter) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockSize.fontScale = fontScale;
  const root = createTestRoot();
  const nothing = () => undefined;
  await act(async () =>
    root.render(
      <AppDialog visible title="Title" onRequestClose={nothing} footer={mockFooter}>
        <></>
      </AppDialog>,
    ),
  );
  expect(mockBody.hasFooter).toBe(hasFooter);
  await act(async () => root.unmount());
});

describe('on Android, whose Modal never says that it closed', () => {
  const onClosed = jest.fn();
  let root: ReturnType<typeof createTestRoot>;
  const show = (visible: boolean, title = 'Title') =>
    act(async () =>
      root.render(
        <AppDialog
          visible={visible}
          title={title}
          onRequestClose={() => undefined}
          onClosed={onClosed}
        >
          <></>
        </AppDialog>,
      ),
    );
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    mockPlatform.OS = 'android';
    onClosed.mockClear();
    root = createTestRoot();
  });
  afterEach(() => void (mockPlatform.OS = 'web'));

  it('tells once for each time that it closes, and not before it ever opens', async () => {
    await show(false);
    await show(false, 'Other');
    expect(onClosed).not.toHaveBeenCalled();
    await show(true);
    await show(true, 'Other');
    expect(onClosed).not.toHaveBeenCalled();
    await show(false);
    await show(false, 'Title');
    expect(onClosed).toHaveBeenCalledTimes(1);
    await show(true);
    await show(false);
    expect(onClosed).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });

  it('tells nothing if its screen goes away while it is open', async () => {
    await show(true);
    await act(async () => root.unmount());
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('leaves it to the Modal elsewhere', async () => {
    mockPlatform.OS = 'ios';
    await show(true);
    await show(false);
    expect(onClosed).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
