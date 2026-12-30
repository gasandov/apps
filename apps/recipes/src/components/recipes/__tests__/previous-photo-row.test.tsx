import { act, type PropsWithChildren } from 'react';

import type * as Row from '@/components/recipes/previous-photo-row';
import { createTestRoot } from '@/components/sync/__tests__/react-root';
import { es } from '@/i18n/es';

const mockScreen: { uri: string; buttons: string[] } = { uri: '', buttons: [] };
const mockInside = ({ children }: PropsWithChildren) => children;

jest.mock('react-native', () => ({ Platform: { OS: 'web' }, View: mockInside }));
jest.mock('@/components/card-button', () => ({
  CardButton({ label }: { label: string }) {
    mockScreen.buttons.push(label);
    return null;
  },
}));
jest.mock('@/components/recipes/recipe-photo', () => ({ RecipePhoto: () => null }));
jest.mock('@/components/ui/text', () => ({ Text: () => null }));
jest.mock('@/hooks/use-shown-photo', () => ({
  usePreviousPhoto: () => ({ uri: mockScreen.uri, isComing: false }),
}));

// Not a normal import, which would run before what the mocks above use.
const { PreviousPhotoRow } = jest.requireActual<typeof Row>(
  '@/components/recipes/previous-photo-row',
);

it.each([
  ['', []],
  ['photo:a', [es.previousPhotos.recover]],
])('offers to recover only a photo that can be seen (%j)', async (uri, buttons) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(mockScreen, { uri, buttons: [] });
  const root = createTestRoot();
  const today = new Date();
  const photo = { id: 'a', recipeId: 'r', replacedAt: today.getTime() };
  await act(async () =>
    root.render(
      <PreviousPhotoRow
        photo={photo}
        position={1}
        title="Mole"
        today={today}
        onRecover={jest.fn()}
      />,
    ),
  );
  expect(mockScreen.buttons).toEqual(buttons);
  await act(async () => root.unmount());
});
