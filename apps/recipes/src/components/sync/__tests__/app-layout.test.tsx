import { act, type PropsWithChildren, useContext } from 'react';

import type * as Layout from '@/app/_layout';
import type * as AppSync from '@/components/sync/app-sync';
import type * as ShownPhoto from '@/hooks/use-shown-photo';
import type { PhotoFile } from '@/lib/cloud-photos/client';
import type { CloudPhotos } from '@/lib/cloud-photos/cloud-photos';
import { MEMBERSHIP_KEY } from '@/lib/sync/membership';
import { FIRST_SYNC_KEY } from '@/lib/sync/sync-access';
import type { AppStore } from '@/store/create-store';
import { recoverRecipe } from '@/store/recently-deleted';
import type * as Store from '@/store/store-provider';
import type { SyncState } from '@/sync/connection';
import type { AppConnectionOptions } from '@/sync/app-connection';
import { loadSyncCode } from '@/sync/load-sync-code';

import { createTestRoot } from './react-root';

/** What was read, in order. Its name lets the mocks below use it. */
const mockReads: string[] = [];
const mockKept = new Map<string, string>();
/** What isn't secret, with the recipes. */
const mockTexts = new Map<string, string>();
/** Another tab, or the app shown again: something may have changed. */
const mockOnChange = new Map<string, () => void>();
const mockWatch = (key: string, onChange: () => void) => {
  mockOnChange.set(key, onChange);
  return () => undefined;
};

jest.mock('@/lib/chef/device-storage', () => ({
  deviceStorage: {
    getItem(key: string) {
      mockReads.push(key);
      return mockTexts.get(key) ?? null;
    },
    setItem: (key: string, value: string) => void mockTexts.set(key, value),
  },
}));
jest.mock('@/lib/sync/membership-storage', () => ({
  membershipStorage: {
    getItem: (key: string) => mockKept.get(key) ?? null,
    setItem: (key: string, value: string) => void mockKept.set(key, value),
    watch: mockWatch,
  },
}));
jest.mock('@/store/persister', () => ({
  createStorageBackend: () => ({
    load: async () => void mockReads.push('recipes'),
    save: async () => undefined,
    close: () => undefined,
  }),
}));
jest.mock('@/sync/load-sync-code', () => ({ loadSyncCode: jest.fn() }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/lib/photo-storage', () => ({ removePhoto: jest.fn() }));
/** The photos of the cloud that this device has. */
const mockFiles = new Set<string>();
jest.mock('@/lib/cloud-photos/device-photos', () => ({
  devicePhotos: {
    uriOf: (photoId: string) => `photo:${photoId}`,
    list: async () => [...mockFiles].map((photoId) => ({ photoId, size: 'thumbnail' })),
    isKept: async ({ photoId, size }: PhotoFile) => size === 'thumbnail' && mockFiles.has(photoId),
    keep: async ({ photoId }: PhotoFile) => void mockFiles.add(photoId),
    read: async () => new Uint8Array([1]),
    remove: () => undefined,
    inTurn: (_file: PhotoFile, _signal: AbortSignal, action: () => Promise<unknown>) => action(),
  },
}));

// All that draws. What is left is the order in which things start, and who gets what.
const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('@/global.css', () => ({}), { virtual: true });
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: async () => true,
  hideAsync: async () => undefined,
}));
jest.mock('@/components/gesture-root', () => ({ GestureRoot: mockInside }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaListener: mockInside }));
jest.mock('uniwind', () => ({ useUniwind: () => ({ theme: 'light' }), Uniwind: {} }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({}));
jest.mock('@/components/icon-font', () => ({ ICON_FONTS: {} }));
jest.mock('@/components/text-font', () => ({ TEXT_FONTS: {} }));
jest.mock('@/components/chef/turnstile-host', () => ({ TurnstileHost: () => null }));
jest.mock('@/components/loading-screen', () => ({ LoadingScreen: () => null }));
jest.mock('@/components/load-error', () => ({}));
jest.mock('@/components/navigation/screen-header', () => ({}));
jest.mock('@/components/navigation/tab-bar', () => ({}));
jest.mock('@/components/notice-bar', () => ({}));
jest.mock('@/components/ui/gluestack-ui-provider', () => ({ GluestackUIProvider: mockInside }));
jest.mock('@/components/recipes/add/add-recipe-provider', () => ({
  AddRecipeProvider: () => <MockScreens />,
}));

// Before the layout is imported, as the API's client takes it then: no test may reach the real API.
jest.mock('@/lib/chef/config', () => ({ API_URL: 'https://api.test' }));
const mockFetch = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
globalThis.fetch = mockFetch;

// Not normal imports, which would run before what the mocks above use.
const { default: RootLayout } = jest.requireActual<typeof Layout>('@/app/_layout');
const { useSyncNotices, LOST_RECIPES_KEY, DISMISSED_KEY } = jest.requireActual<typeof AppSync>(
  '@/components/sync/app-sync',
);

/** What the screens get, each time. */
const seen: AppSync.SyncNotices[] = [];
const note = (now: AppSync.SyncNotices) => void seen.push(now);
const { CloudPhotosContext } = jest.requireActual<typeof ShownPhoto>('@/hooks/use-shown-photo');
const { useAppStore } = jest.requireActual<typeof Store>('@/store/store-provider');
const mockStore: { now?: AppStore; photos?: CloudPhotos } = {};
const noteStore = (now: AppStore, photos?: CloudPhotos) =>
  void Object.assign(mockStore, { now, photos });
/** In the place of all the screens. */
function MockScreens() {
  note(useSyncNotices());
  noteStore(useAppStore(), useContext(CloudPhotosContext));
  return null;
}

let root: ReturnType<typeof createTestRoot>;
const open = () => act(async () => root.render(<RootLayout />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: false });
  mockKept.clear();
  mockTexts.clear();
  jest.mocked(loadSyncCode).mockReset();
  mockFetch.mockReset().mockRejectedValue(new Error('No network in tests'));
  root = createTestRoot();
});
afterEach(() => act(async () => root.unmount()));

// First: the mark is read when the layout is imported, once.
it('reads the mark of the first sync before the recipes, and nothing else of sync', async () => {
  await open();
  expect(mockReads).toEqual([FIRST_SYNC_KEY, 'recipes']);
  expect(loadSyncCode).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
  expect(mockTexts.size).toBe(0);
});

/** Opens the app on a device that is in a space, with a connection that says what the test wants. */
async function openMember(first: SyncState = { status: 'connecting' }, place: object = {}) {
  let state = first;
  let tell: () => void = () => undefined;
  const connect = jest.fn((_options: AppConnectionOptions) => ({
    getState: () => state,
    watch(onChange: () => void) {
      tell = onChange;
      return () => undefined;
    },
    retry: () => undefined,
    stop: () => undefined,
  }));
  jest.mocked(loadSyncCode).mockResolvedValue(connect);
  mockKept.set(MEMBERSHIP_KEY, JSON.stringify({ id: 'one', code: 'A', token: 'secret', ...place }));
  await act(async () => mockOnChange.get(MEMBERSHIP_KEY)?.());
  await open();
  return {
    connect,
    become: (next: SyncState) =>
      act(async () => {
        state = next;
        tell();
      }),
    /** The server says that this device has everything. */
    beUpToDate: (hasRoom = true) =>
      act(async () =>
        connect.mock.calls.at(-1)?.[0].onUpToDate?.(
          () => true,
          () => hasRoom,
        ),
      ),
    /** What each connection does first. */
    askTicket: () =>
      act(async () => {
        await connect.mock.calls.at(-1)?.[0].access.getTicket(new AbortController().signal);
      }),
    lose: (title: string) =>
      act(async () => connect.mock.calls[0]?.[0].onRecipesLost([{ id: title, title }])),
  };
}
const leave = () =>
  act(async () => {
    mockKept.clear();
    mockOnChange.get(MEMBERSHIP_KEY)?.();
  });
const titles = () => seen.at(-1)?.lost.recipes.map(({ title }) => title);
const problem = () => seen.at(-1)?.problem?.kind;
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

it('connects a device that is in a space, and keeps the recipes lost until seen', async () => {
  const { connect, lose } = await openMember();
  expect(connect).toHaveBeenCalledTimes(1);
  await lose('Sopa');
  await lose('Flan');
  expect(titles()).toEqual(['Sopa', 'Flan']);
  // As another tab, or the app when it opens again, would find it.
  expect(JSON.parse(mockTexts.get(LOST_RECIPES_KEY) ?? '')).toMatchObject({
    id: 'one',
    value: [{ title: 'Sopa' }, { title: 'Flan' }],
  });
  await act(async () => seen.at(-1)?.lost.dismiss());
  expect(titles()).toEqual([]);
  expect(mockTexts.get(LOST_RECIPES_KEY)).toBe('');
  expect(connect).toHaveBeenCalledTimes(1);
});

it('says of a lost recipe only what is true now', async () => {
  const { lose } = await openMember();
  await lose('Sopa');
  await lose('Flan');
  const isRecoverable = () => seen.at(-1)?.lost.recipes.map((recipe) => recipe.isRecoverable);
  expect(isRecoverable()).toEqual([false, false]);
  const id = 'Sopa';
  await act(async () => {
    mockStore.now?.setRow('recipes', id, { title: 'Sopa', createdAt: 1, deletedAt: 5 });
  });
  expect(isRecoverable()).toEqual([true, false]);
  await act(async () => void (mockStore.now && recoverRecipe(mockStore.now, id)));
  expect(titles()).toEqual(['Flan']);
  // The person deletes it here, which is no news.
  await act(async () => {
    seen.at(-1)?.lost.forget(id);
    mockStore.now?.setCell('recipes', id, 'deletedAt', 6);
  });
  expect(titles()).toEqual(['Flan']);
});

describe('the photos of other devices', () => {
  const SYNCED = { status: 'synced', isWorking: true, recipesLeft: 0, hasProblem: false } as const;
  const PHOTOS = [1, 2, 3].map((digit) => `${digit}1111111-1111-4111-8111-111111111111`);
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 2, 1, 1, 0x11, 0]);
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  const arrive = async (photoId = '', space = 'one') => {
    await act(async () =>
      mockStore.now?.transaction(() => {
        mockStore.now?.setRow('recipes', photoId, { title: 'Sopa', createdAt: 1 });
        mockStore.now?.setRow('recipePhotos', photoId, { recipeId: photoId, pickedAt: 1 });
        mockStore.now?.setCell('recipePhotos', photoId, 'replacedAt', null);
        mockStore.now?.setCell('photoPlaces', photoId, 'space', space);
      }),
    );
    await settle();
  };
  beforeEach(() => {
    mockFiles.clear();
    mockFetch.mockImplementation(async () => new Response(JPEG));
  });

  it('come only while connected to the space, with the token in the header', async () => {
    const { become } = await openMember();
    await arrive(PHOTOS[0]);
    expect(mockFetch).not.toHaveBeenCalled();
    await become(SYNCED);
    await settle();
    expect(mockFetch.mock.calls.map(([address, init]) => [address, init?.headers])).toEqual([
      [`https://api.test/photos/${PHOTOS[0]}/thumbnail`, { Authorization: 'Bearer secret' }],
    ]);
    expect([...mockFiles]).toEqual([PHOTOS[0]]);
    await become({ status: 'waiting', reason: 'noConnection', retryAt: 1 });
    await arrive(PHOTOS[1]);
    expect(mockFiles.size).toBe(1);
    await become(SYNCED);
    await settle();
    expect(mockFiles.size).toBe(2);
    await leave();
    await arrive(PHOTOS[2]);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('go up from this one only once its recipes are up to date, and are told after that', async () => {
    const [photoId = ''] = PHOTOS;
    mockFiles.add(photoId);
    const { become, beUpToDate } = await openMember();
    await act(async () => {
      mockStore.now?.setRow('recipes', 'mole', { title: 'Mole', photoUri: `photo:${photoId}` });
    });
    mockFetch.mockImplementation(async () => new Response(null, { status: 204 }));
    await become({ ...SYNCED, recipesLeft: 3 });
    await beUpToDate();
    await become({ ...SYNCED, isWorking: true });
    await settle();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockStore.now?.getRowIds('recipePhotos')).toEqual([]);
    await become({ ...SYNCED, isWorking: false });
    await settle();
    expect(mockFetch.mock.calls.map(([address, init]) => [init?.method, address])).toEqual([
      ['PUT', `https://api.test/photos/${photoId}?thumbnail=1`],
    ]);
    expect(mockStore.now?.getRow('recipePhotos', photoId)).toMatchObject({ recipeId: 'mole' });
    expect(mockStore.now?.getCell('recipes', 'mole', 'photoUri')).toBe(`photo:${photoId}`);
  });

  it.each(['spaceFull', 'partTooLarge'] as const)(
    'still come in full if stopped by %s',
    async (reason) => {
      const [photoId = ''] = PHOTOS;
      const { become } = await openMember();
      await act(async () => {
        mockStore.now?.setRow('recipes', 'mole', { title: 'Mole' });
        mockStore.now?.setRow('photoPlaces', photoId, { space: 'one' });
        const row = { recipeId: 'mole', pickedAt: 1, replacedAt: null };
        mockStore.now?.setRow('recipePhotos', photoId, row);
      });
      await become({ status: 'stopped', reason: 'revoked' });
      await settle();
      expect(mockFetch).not.toHaveBeenCalled();
      await become({ status: 'stopped', reason });
      await settle();
      await act(async () => void mockStore.photos?.bringMissing());
      await settle();
      expect(mockFetch.mock.calls.map(([address]) => address)).toEqual([
        `https://api.test/photos/${photoId}/thumbnail`,
        `https://api.test/photos/${photoId}`,
      ]);
      expect(mockStore.photos?.countMissing()).toBe(0);
    },
  );

  it('of another space are not asked for', async () => {
    const { become } = await openMember();
    await become(SYNCED);
    await arrive(PHOTOS[0], 'another');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

/** What another tab, or this one before, left on the device. */
const keep = (key: string, id: string, value: unknown) =>
  mockTexts.set(key, JSON.stringify({ id, value }));
const FLAN = [{ id: 'b', title: 'Flan' }];

it('does not erase what another tab kept, when it wakes up and finds that the device joined', async () => {
  await open();
  await leave(); // This tab saw it out of any space.
  keep(LOST_RECIPES_KEY, 'one', FLAN);
  keep(DISMISSED_KEY, 'one', ['spaceFull']);
  const before = [...mockTexts];
  await openMember();
  expect(titles()).toEqual(['Flan']);
  expect([...mockTexts]).toEqual(before);
});

it('shows nothing of a space that the device left', async () => {
  keep(LOST_RECIPES_KEY, 'an earlier one', FLAN);
  const { lose } = await openMember();
  expect(titles()).toEqual([]);
  await lose('Sopa');
  expect(titles()).toEqual(['Sopa']);
  await leave();
  expect(titles()).toEqual([]);
});

describe('a problem that needs the person', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const WRONG_CLOCK = { status: 'waiting', reason: 'wrongClock', retryAt: 1 } as const;
  const SYNCED = {
    status: 'synced',
    isWorking: false,
    recipesLeft: 0,
    heldUntil: undefined,
    hasProblem: false,
  } as const;

  it('is told only if it lasts', async () => {
    const { become } = await openMember();
    await become(WRONG_CLOCK);
    await wait(4_000);
    expect(problem()).toBeUndefined();
    await become(SYNCED);
    await wait(60_000);
    expect(problem()).toBeUndefined();
    await become(WRONG_CLOCK);
    await wait(3_000);
    await become({ status: 'connecting' });
    await become(WRONG_CLOCK);
    await wait(3_000);
    expect(problem()).toBe('wrongClock');
  });

  it('stays dismissed, also after opening the app again, until it is solved', async () => {
    await openMember(WRONG_CLOCK);
    await wait(6_000);
    await act(async () => seen.at(-1)?.dismissProblem());
    expect(problem()).toBeUndefined();
    await act(async () => root.unmount());
    root = createTestRoot();
    const again = await openMember(WRONG_CLOCK);
    await wait(60_000);
    expect(problem()).toBeUndefined();
    await again.become(SYNCED);
    expect(mockTexts.get(DISMISSED_KEY)).toBe('');
    await again.become(WRONG_CLOCK);
    await wait(6_000);
    expect(problem()).toBe('wrongClock');
  });

  it('goes away once it is solved', async () => {
    const { become } = await openMember(WRONG_CLOCK);
    await wait(6_000);
    expect(problem()).toBe('wrongClock');
    await become({ status: 'connecting' });
    expect(problem()).toBe('wrongClock');
    await become(SYNCED);
    expect(problem()).toBeUndefined();
  });

  it('stays dismissed in this tab, although another one syncs, if it is only of this tab', async () => {
    const TOO_MANY = { status: 'stopped', reason: 'tooManyConnections' } as const;
    const { become } = await openMember(TOO_MANY);
    await wait(6_000);
    expect(problem()).toBe('tooManyConnections');
    await act(async () => seen.at(-1)?.dismissProblem());
    expect(problem()).toBeUndefined();
    expect(mockTexts.get(DISMISSED_KEY)).toBeUndefined(); // The other tabs don't know.
    mockTexts.set(DISMISSED_KEY, ''); // What a tab that syncs leaves.
    await act(async () => mockOnChange.get(DISMISSED_KEY)?.());
    await become({ status: 'connecting' });
    await become(TOO_MANY);
    await wait(60_000);
    expect(problem()).toBeUndefined();
    await become(SYNCED);
    await become(TOO_MANY);
    await wait(6_000);
    expect(problem()).toBe('tooManyConnections');
  });

  it('is not taken to another space', async () => {
    const { become } = await openMember({ status: 'stopped', reason: 'revoked' });
    await wait(6_000);
    await become({ status: 'connecting' });
    mockKept.set(MEMBERSHIP_KEY, JSON.stringify({ id: 'two', code: 'B', token: 'other' }));
    await act(async () => mockOnChange.get(MEMBERSHIP_KEY)?.());
    expect(problem()).toBeUndefined();
  });

  it('is a code that may not work, although all is synced, until there is a new one', async () => {
    const setCode = async (codeMayBeOld: boolean) => {
      const kept = { id: 'one', code: 'A', token: 'secret', codeMayBeOld };
      mockKept.set(MEMBERSHIP_KEY, JSON.stringify(kept));
      await act(async () => mockOnChange.get(MEMBERSHIP_KEY)?.());
    };
    const { become } = await openMember(SYNCED);
    await setCode(true); // As the app finds it if it was closed before the answer.
    await wait(6_000);
    expect(problem()).toBe('codeInDoubt');
    await become(WRONG_CLOCK);
    await wait(6_000);
    expect(problem()).toBe('wrongClock');
    await act(async () => seen.at(-1)?.dismissProblem());
    expect(problem()).toBe('codeInDoubt');
    await act(async () => seen.at(-1)?.dismissProblem());
    await become(SYNCED);
    await wait(6_000);
    expect(problem()).toBeUndefined();
    await setCode(false);
    await setCode(true);
    await wait(4_000);
    expect(problem()).toBeUndefined(); // It has to last again.
    await wait(2_000);
    expect(problem()).toBe('codeInDoubt');
    await become({ status: 'stopped', reason: 'revoked' });
    await wait(6_000);
    expect(problem()).toBe('revoked');
    await act(async () => seen.at(-1)?.dismissProblem());
    expect(problem()).toBeUndefined();
  });

  describe('about a code in doubt', () => {
    /** Another code each time, as the app remembers which ones are old. */
    let codes = 0;
    function serverSays(codeIsCurrent: boolean) {
      const reply = Response.json({}, { status: 201 });
      // Its real one takes longer than the clock of the test.
      reply.json = async () => ({ ticket: 't', serverTime: 1, codeIsCurrent });
      mockFetch.mockResolvedValue(reply);
    }
    /** What a lost answer leaves on the device, `ago` (ms). */
    async function keepDoubt(ago: number) {
      const asking = [{ id: 'lost', at: Date.now() - ago, isMixed: false }];
      const code = `CODE${++codes}`;
      const kept = { id: 'one', code, token: 'secret', codeMayBeOld: true, asking };
      mockKept.set(MEMBERSHIP_KEY, JSON.stringify(kept));
      await act(async () => mockOnChange.get(MEMBERSHIP_KEY)?.());
    }
    const dismiss = () => act(async () => seen.at(-1)?.dismissProblem());

    it.each([
      ['synced', SYNCED],
      ['firstSync', { status: 'firstSync', done: 0, total: 0, hasProblem: false }],
    ] as const)('ends if the server says that it works, once %s', async (_status, connected) => {
      serverSays(true);
      const { become } = await openMember();
      await keepDoubt(60_000);
      await wait(6_000);
      expect(problem()).toBe('codeInDoubt');
      expect(mockFetch).not.toHaveBeenCalled(); // Not without a connection.
      await become(connected);
      await wait(100);
      expect(problem()).toBeUndefined();
      await wait(60 * 60_000);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('never shows if the check of the first minute settles it', async () => {
      serverSays(true);
      await openMember(SYNCED);
      await keepDoubt(0);
      for (let second = 0; second < 70; second++) {
        await wait(1_000);
        expect(problem()).toBeUndefined();
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('waits for the request without a connection too, but not a minute more', async () => {
      await openMember();
      await keepDoubt(20_000);
      await wait(44_000);
      expect(problem()).toBeUndefined();
      await wait(2_000);
      expect(problem()).toBe('codeInDoubt');
    });

    it('shows at once when the server says that the code is old, although it was dismissed', async () => {
      serverSays(false);
      const { become } = await openMember();
      await keepDoubt(60_000);
      await wait(6_000);
      await dismiss();
      expect(problem()).toBeUndefined();
      await become(SYNCED);
      await wait(100);
      expect(problem()).toBe('codeOld');
      // Dismissed again, it stays so.
      await dismiss();
      await wait(60_000);
      expect(problem()).toBeUndefined();
    });

    it('stays dismissed when the app opens again and knows only of a doubt', async () => {
      serverSays(false);
      await openMember(SYNCED);
      await keepDoubt(60_000);
      await wait(100);
      expect(problem()).toBe('codeOld');
      await dismiss();
      await act(async () => root.unmount());
      root = createTestRoot();
      mockFetch.mockRejectedValue(new Error('No answer'));
      await open();
      await keepDoubt(60_000);
      await wait(6_000);
      expect(problem()).toBeUndefined();
    });
  });

  it('is having no way back, on a device without a code, once the server says so', async () => {
    const reply = Response.json({}, { status: 201 });
    const say = (google: string) => {
      reply.json = async () => ({ ticket: 't', serverTime: 1, google });
      mockFetch.mockResolvedValue(reply);
    };
    say('this_device');
    const { askTicket } = await openMember(SYNCED);
    const place = JSON.stringify({ id: 'one', token: 'secret' });
    mockKept.set(MEMBERSHIP_KEY, place);
    await act(async () => mockOnChange.get(MEMBERSHIP_KEY)?.());
    await askTicket();
    await wait(6_000);
    expect(problem()).toBeUndefined();
    say('none');
    await askTicket();
    await wait(6_000);
    expect(problem()).toBe('noWayBack');
    await act(async () => seen.at(-1)?.dismissProblem());
    expect(problem()).toBeUndefined();
  });

  it('ends with the space', async () => {
    await openMember({ status: 'stopped', reason: 'revoked' });
    await wait(6_000);
    expect(problem()).toBe('revoked');
    await leave();
    expect(problem()).toBeUndefined();
  });
});

describe('moving to the space of a Google account', () => {
  const BEFORE = { id: 'before', code: 'B', token: 'old' };
  const SYNCED: SyncState = {
    status: 'synced',
    isWorking: false,
    recipesLeft: 0,
    heldUntil: undefined,
    hasProblem: false,
  };
  const kept = () => JSON.parse(mockKept.get(MEMBERSHIP_KEY) ?? '');

  it('ends once this device is up to date there, and not before', async () => {
    const { connect, become } = await openMember(undefined, { id: 'moved', previous: BEFORE });
    await become({ ...SYNCED, isWorking: true });
    expect(kept().previous).toMatchObject(BEFORE);
    // The state of the space before: the first sync with this one isn't done.
    await become(SYNCED);
    expect(kept().previous).toMatchObject(BEFORE);
    await become({ ...SYNCED, isWorking: true });
    await act(async () => connect.mock.calls.at(-1)?.[0].access.markFirstSyncDone());
    expect(kept().previous).toMatchObject(BEFORE);
    await become(SYNCED);
    expect(kept()).not.toHaveProperty('previous');
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('is told to the devices that stay, once for each time', async () => {
    jest.useFakeTimers();
    const { askTicket } = await openMember(SYNCED);
    const say = async (spaceMovedAt: number) => {
      mockFetch.mockImplementation(async () =>
        Response.json({ ticket: 't', serverTime: 1, google: 'none', spaceMovedAt }),
      );
      await askTicket();
      await wait(6_000);
    };
    await say(5);
    expect(problem()).toBe('spaceMoved');
    await act(async () => seen.at(-1)?.dismissProblem());
    await say(5);
    expect(problem()).toBeUndefined();
    await say(9);
    expect(problem()).toBe('spaceMoved');
    jest.useRealTimers();
  });
});
