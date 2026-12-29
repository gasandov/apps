import { launchImageLibraryAsync } from 'expo-image-picker';
import { act, type PropsWithChildren, type ReactNode, useState } from 'react';

import type * as Step from '@/components/recipes/add/import-step';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';
import { EMPTY_IMPORT, type ImportContent } from '@/lib/import/import-content';

const mockPlatform = { OS: 'ios' };
const mockButtons = new Map<string, Readonly<{ isDisabled?: boolean; onPress: () => void }>>();
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('react-native', () => ({ Platform: mockPlatform }));
type Pressed = Readonly<{ children: ReactNode; isDisabled?: boolean; onPress: () => void }>;
jest.mock('@/components/fields/field-button', () => ({
  FieldButton({ children, isDisabled, onPress }: Pressed) {
    const text = [children].flat().at(-1) as { props: { children: string } }; // After a spinner.
    mockButtons.set(text.props.children, { isDisabled, onPress });
    return null;
  },
}));
jest.mock('@/components/fields/text-field', () => ({ TextField: mockNothing }));
jest.mock('@/components/ui/button', () => ({
  Button: mockNothing,
  ButtonSpinner: mockNothing,
  ButtonText: mockNothing,
}));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/text', () => ({ Text: mockNothing }));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/hooks/use-recipe-import', () => ({
  useRecipeImport: () => ({ pending: false, error: null, reset: () => undefined }),
}));

// Not a normal import, which would run before what the mocks above use.
const { ImportStep } = jest.requireActual<typeof Step>('@/components/recipes/add/import-step');

const pickLabel = es.importRecipe.pick.image;
const NOTHING = { canceled: true, assets: null } as const;
let shown: ImportContent;
function Dialog() {
  const [content, setContent] = useState<ImportContent>({ ...EMPTY_IMPORT, source: 'image' });
  return (
    <ImportStep
      content={content}
      onContentChange={(change) =>
        setContent((current) => (shown = typeof change === 'function' ? change(current) : change))
      }
      onDraft={mockNothing}
      onWriteByHand={mockNothing}
      onStateChange={() => undefined}
    />
  );
}

let root: ReturnType<typeof createTestRoot>;
let close: (result: Awaited<ReturnType<typeof launchImageLibraryAsync>>) => void;
const launch = jest.mocked(launchImageLibraryAsync);
const pressTwice = () =>
  act(async () => {
    const pick = mockButtons.get(pickLabel);
    pick?.onPress();
    pick?.onPress();
  });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockButtons.clear();
  launch.mockReset().mockImplementation(() => new Promise((resolve) => (close = resolve)));
  root = createTestRoot();
  await act(async () => root.render(<Dialog />));
});
afterEach(() => act(async () => root.unmount()));

it('opens the picker of a phone once, and nothing else can start until it closes', async () => {
  mockPlatform.OS = 'ios';
  await pressTwice();
  expect(launch).toHaveBeenCalledTimes(1);
  expect(mockButtons.get(pickLabel)?.isDisabled).toBe(true);
  await act(async () => close(NOTHING));
  expect(mockButtons.get(pickLabel)?.isDisabled).toBe(false);

  await pressTwice();
  expect(launch).toHaveBeenCalledTimes(2);
  const asset = { uri: 'file:a', width: 1, height: 1, fileName: 'a.jpg', mimeType: 'image/jpeg' };
  await act(async () => close({ canceled: false, assets: [asset] }));
  expect(shown.file).toMatchObject({ uri: 'file:a', name: 'a.jpg' });
});

it('can be used again after the picker fails', async () => {
  mockPlatform.OS = 'ios';
  launch.mockRejectedValueOnce(new Error('No'));
  await act(async () => mockButtons.get(pickLabel)?.onPress());
  expect(mockButtons.get(pickLabel)?.isDisabled).toBe(false);
  await pressTwice();
  expect(launch).toHaveBeenCalledTimes(2);
});

it('waits for nothing on web, where a browser may not say that it was cancelled', async () => {
  mockPlatform.OS = 'web';
  await act(async () => mockButtons.get(pickLabel)?.onPress());
  expect(mockButtons.get(pickLabel)?.isDisabled).toBe(false);
  await act(async () => mockButtons.get(pickLabel)?.onPress());
  expect(launch).toHaveBeenCalledTimes(2);
});

describe('another file, on web', () => {
  const { pickChange, submit, sources } = es.importRecipe;
  const press = (label: string) => act(async () => mockButtons.get(label)?.onPress());
  const image = (uri: string) => ({
    canceled: false as const,
    assets: [{ uri, width: 1, height: 1, fileName: uri, mimeType: 'image/jpeg' }],
  });
  const canSubmit = () => mockButtons.get(submit)?.isDisabled === false;

  beforeEach(async () => {
    mockPlatform.OS = 'web';
    await press(pickLabel);
    await act(async () => close(image('blob:first')));
    expect(canSubmit()).toBe(true);
    await press(pickChange);
  });

  it('is waited for: the one before is not imported meanwhile', async () => {
    expect(canSubmit()).toBe(false);
    await act(async () => close(image('blob:second')));
    expect(shown.file?.uri).toBe('blob:second');
    expect(canSubmit()).toBe(true);
  });

  it('leaves the one before if it is cancelled', async () => {
    await act(async () => close(NOTHING));
    expect(shown.file?.uri).toBe('blob:first');
  });

  it('does not replace one picked after it', async () => {
    const closeSecond = close;
    await press(pickLabel);
    await act(async () => close(image('blob:third')));
    await act(async () => closeSecond(image('blob:second')));
    expect(shown.file?.uri).toBe('blob:third');
  });

  it('is ignored if the source changed meanwhile', async () => {
    await press(sources.video);
    await act(async () => close(image('blob:second')));
    expect(shown).toMatchObject({ source: 'video', file: null });
  });
});
