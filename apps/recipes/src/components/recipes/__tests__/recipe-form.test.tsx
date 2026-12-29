import {
  act,
  type ComponentProps,
  type PropsWithChildren,
  type ReactNode,
  StrictMode,
} from 'react';

import type { PhotoPicker } from '@/components/recipes/photo-picker';
import type * as Form from '@/components/recipes/recipe-form';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';
import { draftFromRecipe, emptyDraft } from '@/lib/recipe-draft';
import { createAppStore } from '@/store/create-store';
import { addRecipe, getRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

const mockButtons = new Map<string, () => void>();
const mockShown: { message?: string; photo?: ComponentProps<typeof PhotoPicker> } = {};
const mockPhoto = {
  whileKeeping: (): void | Promise<void> => undefined,
  keptAs: (uri: string) => uri,
  release: jest.fn(),
  remove: jest.fn(),
};
/** The guard that asks before leaving: whether it is on, as `usePreventRemove` does it. */
const mockGuard = { isWanted: false, isOn: false };
const mockRemoveUnused = jest.fn();
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

jest.mock('expo-router', () => ({
  usePreventRemove(isWanted: boolean) {
    jest.requireActual('react').useEffect(() => {
      Object.assign(mockGuard, { isWanted, isOn: isWanted });
    }, [isWanted]); // Once turned off by hand, only a change turns it on again.
    return () => void (mockGuard.isOn = false);
  },
}));
jest.mock('@/hooks/use-remove-photo', () => ({ useRemovePhoto: () => mockRemoveUnused }));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  KeyboardAvoidingView: mockInside,
  ScrollView: mockInside,
}));
jest.mock('@/components/ui/button', () => ({
  Button({ children, onPress }: Readonly<{ children: ReactNode; onPress: () => void }>) {
    const label = (children as { props: { children: string } }).props.children; // The text.
    mockButtons.set(label, onPress);
    return null;
  },
  ButtonText: mockNothing,
}));
jest.mock('@/components/recipes/form-field', () => ({
  FormField: mockNothing,
  FieldError({ message }: Readonly<{ message?: string }>) {
    mockShown.message = message;
    return null;
  },
}));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/heading', () => ({ Heading: mockNothing }));
jest.mock('@/components/ui/text', () => ({ Text: mockNothing }));
jest.mock('@/components/confirm-dialog', () => ({ ConfirmDialog: mockNothing }));
jest.mock('@/components/recipes/collapsible-row', () => ({ CollapsibleRow: mockNothing }));
jest.mock('@/components/recipes/ingredient-row', () => ({ IngredientRow: mockNothing }));
jest.mock('@/components/recipes/photo-picker', () => ({
  PhotoPicker(props: ComponentProps<typeof PhotoPicker>) {
    mockShown.photo = props;
    return null;
  },
}));
jest.mock('@/components/recipes/servings-stepper', () => ({ ServingsStepper: mockNothing }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/lib/photo-storage', () => ({
  keepPhoto: async (uri: string) => {
    await mockPhoto.whileKeeping();
    return mockPhoto.keptAs(uri);
  },
  releasePickedPhoto: (uri: string) => mockPhoto.release(uri),
  removePhoto: (uri: string) => mockPhoto.remove(uri),
}));

// Not a normal import, which would run before what the mocks above use.
const { RecipeForm } = jest.requireActual<typeof Form>('@/components/recipes/recipe-form');

const { save, cancel, saving, photoSaveFailed, photoFailed, photoLate, saveFailed, deleted } =
  es.recipeForm;
const press = (label: string) => act(async () => mockButtons.get(label)?.());
const pick = (uri?: string) => act(async () => mockShown.photo?.onPick(Promise.resolve(uri)));
let root: ReturnType<typeof createTestRoot>;
let isDeleted: boolean;
const onLeave = jest.fn();
const onSave = jest.fn(() => onLeave);
const onSaveAsNew = jest.fn(() => onLeave);
const onCancel = jest.fn();

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockButtons.clear();
  jest.clearAllMocks();
  mockPhoto.whileKeeping = () => undefined;
  mockPhoto.keptAs = (uri) => uri;
  isDeleted = false;
  const store = createAppStore();
  const recipe = getRecipe(store, addRecipe(store, pastaInput(), testDeps()));
  if (recipe === undefined) {
    throw new Error('It was just added');
  }
  root = createTestRoot();
  const editing = { isDeleted: () => isDeleted, photoToKeep: (uri: string) => uri, onSaveAsNew };
  await act(async () =>
    root.render(
      <RecipeForm
        initialDraft={draftFromRecipe(recipe)}
        onCancel={onCancel}
        onSave={onSave}
        editing={editing}
      />,
    ),
  );
});
afterEach(() => act(async () => root.unmount()));

it('says first that the recipe was deleted, and then saves a new one', async () => {
  isDeleted = true;
  await press(save);
  expect(mockShown.message).toBe(deleted.message);
  expect(onSave).not.toHaveBeenCalled();
  expect(onSaveAsNew).not.toHaveBeenCalled();
  await press(deleted.saveAsNew);
  expect(onSaveAsNew).toHaveBeenCalledTimes(1);
  expect(onSave).not.toHaveBeenCalled();
});

it.each(['before the second press', 'while the photo is saved'])(
  'saves in the original if it was recovered %s',
  async (when) => {
    isDeleted = true;
    await press(save);
    const recover = () => void (isDeleted = false);
    if (when === 'before the second press') {
      recover();
    } else {
      mockPhoto.whileKeeping = recover;
    }
    await press(deleted.saveAsNew);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSaveAsNew).not.toHaveBeenCalled();
  },
);

it('saves nothing yet if it is deleted while the photo is saved', async () => {
  mockPhoto.whileKeeping = () => void (isDeleted = true);
  await press(save);
  expect(mockShown.message).toBe(deleted.message);
  expect(onSave).not.toHaveBeenCalled();
  expect(onSaveAsNew).not.toHaveBeenCalled();
  await press(deleted.saveAsNew);
  expect(onSaveAsNew).toHaveBeenCalledTimes(1);
});

/** A photo that takes until the test says so. */
function slowPhoto() {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  mockPhoto.whileKeeping = () => promise;
  return {
    keep: () => act(async () => resolve()),
    fail: () => act(async () => reject(new Error('No space'))),
  };
}
const pressTwice = () =>
  act(async () => {
    const onPress = mockButtons.get(save);
    onPress?.();
    onPress?.();
  });

it('saves once if Guardar is pressed twice in the same moment, or again while it saves', async () => {
  const photo = slowPhoto();
  await pressTwice();
  await press(saving);
  await photo.keep();
  await press(saving);
  expect(onSave).toHaveBeenCalledTimes(1);
});

it('can be saved again after the photo failed, also once', async () => {
  const photo = slowPhoto();
  await press(save);
  await photo.fail();
  expect(mockShown.message).toBe(photoSaveFailed);
  expect(onSave).not.toHaveBeenCalled();

  mockPhoto.whileKeeping = () => undefined;
  await pressTwice();
  expect(onSave).toHaveBeenCalledTimes(1);
});

describe('a photo that is kept after the form closed', () => {
  beforeEach(() => {
    mockPhoto.keptAs = () => 'photo:late';
  });

  it.each([
    ['by leaving the screen', async () => act(async () => root.unmount())],
    // The button is disabled one render later, so it can still be pressed.
    ['with Cancelar', () => press(cancel)],
  ])('saves nothing and is removed: closed %s', async (_, close) => {
    const photo = slowPhoto();
    await press(save);
    await close();
    await photo.keep();
    expect(onSave).not.toHaveBeenCalled();
    expect(onSaveAsNew).not.toHaveBeenCalled();
    expect(mockPhoto.remove).toHaveBeenCalledWith('photo:late');
  });

  it('saves nothing if Guardar is pressed after Cancelar', async () => {
    await press(cancel);
    await press(save);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });
});

it('frees each picked photo once it is not shown, and the last one on closing', async () => {
  await pick('blob:a');
  await pick('blob:b');
  expect(mockPhoto.release).toHaveBeenCalledWith('blob:a');
  expect(mockPhoto.release).not.toHaveBeenCalledWith('blob:b');
  await act(async () => root.unmount());
  expect(mockPhoto.release).toHaveBeenCalledWith('blob:b');
});

describe('a recipe that can not be saved', () => {
  const failure = new Error('No');
  const fail = () => {
    throw failure;
  };
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockPhoto.keptAs = (uri) => (uri === 'blob:a' ? 'photo:kept' : uri);
  });
  afterEach(() => error.mockRestore());

  it.each([
    ['the original', save, onSave],
    ['a new one', deleted.saveAsNew, onSaveAsNew],
  ])('says so, goes on asking before leaving, and can try again: %s', async (_, label, saver) => {
    await pick('blob:a');
    expect(mockGuard.isOn).toBe(true);
    if (label !== save) {
      isDeleted = true;
      await press(save);
    }
    saver.mockImplementationOnce(fail);
    await press(label);
    expect(mockShown.message).toBe(saveFailed);
    expect(error).toHaveBeenCalledWith(expect.any(String), failure);
    expect(mockGuard.isOn).toBe(true);
    expect(onLeave).not.toHaveBeenCalled();
    // What was picked is still there, and what was kept of it isn't needed.
    expect(mockShown.photo?.uri).toBe('blob:a');
    expect(mockPhoto.release).not.toHaveBeenCalledWith('blob:a');
    expect(mockRemoveUnused).toHaveBeenCalledWith('photo:kept');

    await press(label);
    expect(saver).toHaveBeenCalledTimes(2);
    expect(saver).toHaveBeenLastCalledWith(expect.objectContaining({ photoUri: 'photo:kept' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(mockGuard.isOn).toBe(false);
  });

  it('never deletes the photo that the recipe already had', async () => {
    await pick('photo:old');
    onSave.mockImplementationOnce(fail);
    await press(save);
    expect(mockShown.message).toBe(saveFailed);
    expect(mockRemoveUnused).not.toHaveBeenCalled();
  });
});

it('is saved once also as React runs it in development', async () => {
  await act(async () => root.unmount());
  root = createTestRoot();
  const draft = { ...emptyDraft(), title: 'Mole', steps: ['Muele.'] };
  await act(async () =>
    root.render(
      <StrictMode>
        <RecipeForm initialDraft={draft} onCancel={onCancel} onSave={onSave} />
      </StrictMode>,
    ),
  );
  await pressTwice();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onLeave).toHaveBeenCalledTimes(1);
});

/** A photo picked now, that comes when the test says so. */
async function slowPick() {
  const { promise, resolve, reject } = Promise.withResolvers<string | undefined>();
  await act(async () => mockShown.photo?.onPick(promise));
  return {
    come: (uri?: string) => act(async () => resolve(uri)),
    fail: () => act(async () => reject(new Error('No network'))),
  };
}
const saved = (photoUri: string) => [[expect.objectContaining({ photoUri })]];

describe('a photo that has not come yet', () => {
  it('is not saved nor shown after the photo is removed, but freed', async () => {
    const photo = await slowPick();
    await act(async () => mockShown.photo?.onRemove());
    await press(save);
    expect(onSave.mock.calls).toEqual(saved(''));
    await photo.come('blob:late');
    expect(mockShown.photo?.uri).toBe('');
    expect(mockPhoto.release).toHaveBeenCalledWith('blob:late');
  });

  it('is waited for on saving, and is in the recipe', async () => {
    const photo = await slowPick();
    await press(save);
    expect(onSave).not.toHaveBeenCalled();
    expect(mockButtons.has(saving)).toBe(true);
    await photo.come('photo:new');
    expect(onSave.mock.calls).toEqual(saved('photo:new'));
  });

  it('is in the recipe if it comes in the same moment as the press', async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    await act(async () => mockShown.photo?.onPick(promise));
    await act(async () => {
      const onPress = mockButtons.get(save); // As drawn before it came.
      resolve('photo:new');
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      onPress?.();
    });
    expect(onSave.mock.calls).toEqual(saved('photo:new'));
  });

  it('is not needed if nothing was picked', async () => {
    const photo = await slowPick();
    await press(save);
    await photo.come();
    expect(onSave.mock.calls).toEqual(saved(''));
  });

  it('saves nothing if it fails, says so, and then saves without it if asked again', async () => {
    const photo = await slowPick();
    await press(save);
    await photo.fail();
    expect(mockShown.message).toBe(photoFailed);
    expect(onSave).not.toHaveBeenCalled();
    await press(save);
    expect(onSave.mock.calls).toEqual(saved(''));
  });

  it('is not saved, but freed, if the form closed meanwhile', async () => {
    const photo = await slowPick();
    await press(save);
    await act(async () => root.unmount());
    await photo.come('blob:late');
    expect(onSave).not.toHaveBeenCalled();
    expect(mockPhoto.release).toHaveBeenCalledWith('blob:late');
  });

  describe('for too long', () => {
    beforeEach(() => void jest.useFakeTimers());
    afterEach(() => void jest.useRealTimers());
    const waitTooLong = () => act(() => jest.advanceTimersByTimeAsync(10_000));

    it('is said, and it is still shown and saved if it comes', async () => {
      const photo = await slowPick();
      await press(save);
      await waitTooLong();
      expect(mockShown.message).toBe(photoLate);
      expect(onSave).not.toHaveBeenCalled();
      await photo.come('photo:new');
      expect(mockShown.photo?.uri).toBe('photo:new');
      expect(mockShown.message).toBeUndefined();
      await press(save);
      expect(onSave.mock.calls).toEqual(saved('photo:new'));
    });

    it('is left out if asked again, also if it comes during that save', async () => {
      const photo = await slowPick();
      await press(save);
      await waitTooLong();
      const kept = slowPhoto();
      await press(save);
      await photo.come('blob:late');
      expect(mockShown.photo?.uri).toBe('');
      expect(mockPhoto.release).toHaveBeenCalledWith('blob:late');
      await kept.keep();
      expect(onSave.mock.calls).toEqual(saved(''));
    });
  });
});

it('says that it was deleted, and no longer that it could not be saved', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  onSave.mockImplementationOnce(() => {
    throw new Error('No');
  });
  await press(save);
  expect(mockShown.message).toBe(saveFailed);
  isDeleted = true;
  await press(save);
  expect(mockShown.message).toBe(deleted.message);
  error.mockRestore();
});

it('does not stay on saving if the form can not be left, and asks again before leaving', async () => {
  await pick('photo:new');
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const failure = new Error('No');
  onLeave.mockImplementationOnce(() => {
    throw failure;
  });
  await press(save);
  expect(error).toHaveBeenCalledWith(expect.any(String), failure);
  expect(mockGuard).toEqual({ isWanted: true, isOn: true });
  await press(save); // It can be pressed again, and leaves.
  expect(onLeave).toHaveBeenCalledTimes(2);
  error.mockRestore();
});
