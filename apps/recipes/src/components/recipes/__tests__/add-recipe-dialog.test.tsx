import { act, type ComponentProps, type PropsWithChildren, useEffect } from 'react';

import type { AddRecipeChoices } from '@/components/recipes/add/add-recipe-choices';
import type * as Provider from '@/components/recipes/add/add-recipe-provider';
import type { ImportStep } from '@/components/recipes/add/import-step';
import { createTestRoot } from '@/components/sync/__tests__/react-root';

const mockScreen: {
  choices?: ComponentProps<typeof AddRecipeChoices>;
  importing?: ComponentProps<typeof ImportStep>;
} = {};
/** What happened, in order. */
const mockLog: unknown[] = [];
const mockInside = ({ children }: PropsWithChildren) => children;
const mockNothing = () => null;

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: (href: unknown) => mockLog.push(href) }),
}));
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, View: mockInside }));
jest.mock('@/lib/add-recipe/back-entry', () => ({
  addBackEntry: () => {
    mockLog.push('entry');
    let isThere = true;
    return async () => {
      if (isThere) mockLog.push('no entry');
      isThere = false;
    };
  },
  skipLeftoverEntries: () => () => undefined,
  warnBeforeUnload: () => () => undefined,
}));
jest.mock('@/components/app-dialog', () => ({ AppDialog: mockInside }));
jest.mock('@/components/chef/turnstile-host', () => ({ TurnstileHost: mockNothing }));
jest.mock('@/components/confirm-dialog', () => ({ ConfirmActions: mockNothing }));
jest.mock('@/components/icon', () => ({ Icon: mockNothing }));
jest.mock('@/components/ui/button', () => ({ Button: mockNothing }));
jest.mock('@/components/ui/text', () => ({ Text: mockNothing }));
jest.mock('@/components/recipes/add/dictate-step', () => ({ DictateStep: mockNothing }));
jest.mock('@/components/recipes/add/add-recipe-choices', () => ({
  AddRecipeChoices(props: ComponentProps<typeof AddRecipeChoices>) {
    mockScreen.choices = props;
    return null;
  },
}));
jest.mock('@/components/recipes/add/import-step', () => ({
  ImportStep(props: ComponentProps<typeof ImportStep>) {
    mockScreen.importing = props;
    return null;
  },
}));

// Not a normal import, which would run before what the mocks above use.
const { AddRecipeProvider, useAddRecipe } = jest.requireActual<typeof Provider>(
  '@/components/recipes/add/add-recipe-provider',
);

let root: ReturnType<typeof createTestRoot>;
let open: ReturnType<typeof useAddRecipe>;
function Page() {
  const openDialog = useAddRecipe();
  useEffect(() => void (open = openDialog), [openDialog]);
  return null;
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockLog.length = 0;
  root = createTestRoot();
  await act(async () =>
    root.render(
      <AddRecipeProvider>
        <Page />
      </AddRecipeProvider>,
    ),
  );
});
afterEach(() => act(async () => root.unmount()));

const writeTwice = () =>
  act(async () => {
    mockScreen.choices?.onChoose('write');
    mockScreen.choices?.onChoose('write');
  });
const ONE_FORM = ['entry', 'no entry', '/recipes/new'];

it('opens one form if it is pressed twice in the same moment, after leaving its entry', async () => {
  await act(async () => open());
  await writeTwice();
  expect(mockLog).toEqual(ONE_FORM);
});

it('opens one form for a draft that comes while the person presses to write by hand', async () => {
  await act(async () => open('import'));
  await act(async () => {
    mockScreen.importing?.onDraft();
    mockScreen.importing?.onWriteByHand('https://example.com');
  });
  expect(mockLog).toEqual(ONE_FORM);
});

it('opens another form the next time that the dialog opens', async () => {
  await act(async () => open());
  await writeTwice();
  await act(async () => open());
  await writeTwice();
  expect(mockLog).toEqual([...ONE_FORM, ...ONE_FORM]);
});
