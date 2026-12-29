import { act, type PropsWithChildren, useEffect, useId } from 'react';

import type * as Form from '@/components/recipes/recipe-form';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';
import { emptyDraft, emptyIngredient } from '@/lib/recipe-draft';

/** Whether each control of the form can be used, by its name. */
const mockControls = new Map<string, boolean>();
const mockPress: { save?: () => void } = {};
const mockPhoto: { keep: Promise<string> } = { keep: Promise.resolve('') };
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;
const mockScreen = {
  useControl(name: string, isUsable: boolean) {
    const id = useId();
    useEffect(() => {
      mockControls.set(`${name} ${id}`, isUsable);
      return () => void mockControls.delete(`${name} ${id}`);
    }, [name, id, isUsable]);
  },
};

jest.mock('expo-router', () => ({ usePreventRemove: () => () => undefined }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('react-native', () => ({
  Platform: { OS: 'ios' }, // Also with the button of the camera.
  AccessibilityInfo: {},
  KeyboardAvoidingView: mockInside,
  ScrollView: mockInside,
  View: mockInside,
}));
type Named = Readonly<{ isDisabled?: boolean; accessibilityLabel?: string; onPress: () => void }>;
jest.mock('@/components/ui/button', () => ({
  Button({ children, isDisabled, accessibilityLabel, onPress }: PropsWithChildren<Named>) {
    const { props } = children as { props: { children?: unknown } }; // Its text, or an icon.
    const label = accessibilityLabel ?? String(props.children);
    mockScreen.useControl(label, isDisabled !== true);
    if (label === jest.requireActual('@/i18n/es').es.recipeForm.save) mockPress.save = onPress;
    return null;
  },
  ButtonText: mockNothing,
}));
jest.mock('@/components/fields/text-field', () => ({
  TextField(props: Readonly<{ 'aria-label': string; editable?: boolean }>) {
    mockScreen.useControl(props['aria-label'], props.editable !== false);
    return null;
  },
}));
jest.mock('@/components/fields/select-field', () => ({
  SelectField({ label, isDisabled }: Readonly<{ label: string; isDisabled?: boolean }>) {
    mockScreen.useControl(label, isDisabled !== true);
    return null;
  },
}));
jest.mock('@/components/ui/pressable', () => ({ Pressable: mockInside }));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/heading', () => ({ Heading: mockNothing }));
jest.mock('@/components/ui/text', () => ({ Text: mockNothing }));
jest.mock('@/components/icon', () => ({ Icon: mockNothing }));
jest.mock('@/components/confirm-dialog', () => ({ ConfirmDialog: mockNothing }));
jest.mock('@/components/recipes/recipe-photo', () => ({ RecipePhoto: mockNothing }));
jest.mock('@/hooks/use-remove-photo', () => ({ useRemovePhoto: () => () => undefined }));
jest.mock('@/lib/uuid', () => ({}));
jest.mock('@/lib/photo-storage', () => ({
  keepPhoto: () => mockPhoto.keep,
  releasePickedPhoto: () => undefined,
}));

// Not a normal import, which would run before what the mocks above use.
const { RecipeForm } = jest.requireActual<typeof Form>('@/components/recipes/recipe-form');

const usable = () => [...mockControls].filter(([, isUsable]) => isUsable).map(([name]) => name);

it('nothing can be changed while a photo is being saved, and all again if it fails', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { promise, reject } = Promise.withResolvers<string>();
  mockPhoto.keep = promise;
  const root = createTestRoot();
  const draft = {
    ...emptyDraft(),
    title: 'Mole',
    photoUri: 'file:a',
    ingredients: [{ ...emptyIngredient, name: 'chile', quantity: '2', unit: 'piece' as const }],
    steps: ['Muele.'],
  };
  await act(async () =>
    root.render(
      <RecipeForm
        initialDraft={{ ...draft, ingredients: [...draft.ingredients, emptyIngredient] }}
        onCancel={() => undefined}
        onSave={() => () => undefined}
      />,
    ),
  );
  const before = usable();
  expect(before).toHaveLength(mockControls.size);
  expect(before.length).toBeGreaterThan(20);

  await act(async () => mockPress.save?.());
  expect(usable()).toEqual([]);
  expect(mockControls.size).toBe(before.length);

  await act(async () => reject(new Error('No space')));
  expect(usable()).toHaveLength(before.length);
  expect(mockControls.size).toBe(before.length);
  expect([...mockControls.keys()].some((name) => name.startsWith(es.recipeForm.save))).toBe(true);
  await act(async () => root.unmount());
});
