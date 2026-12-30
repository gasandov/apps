import type * as React from 'react';
import { act, type PropsWithChildren, type ReactNode } from 'react';

import type * as Card from '@/components/sync/sync-card';
import { es } from '@/i18n/es';
import type { Entry } from '@/lib/sync/client';
import type * as Google from '@/lib/sync/google-entry';
import type { SignInResult } from '@/lib/sync/google-sign-in';
import * as Membership from '@/lib/sync/membership';
import type { TooLarge } from '@/lib/sync/too-large';
import type { AppSyncState } from '@/sync/sync-switch';

import { loadQrDrawing } from '../load-qr-drawing';

import { createTestRoot } from './react-root';

const CODE = 'A'.repeat(28);
const SHOWN = Array.from({ length: 7 }, () => 'AAAA').join('-');
const QR = `https://app.test/settings#sync=${CODE}`;
const NEW_CODE = 'B'.repeat(28);
const NEW_SHOWN = SHOWN.replaceAll('A', 'B');
const NEW_QR = `https://app.test/settings#sync=${NEW_CODE}`;
const ENTRY: Entry = { code: CODE, token: 'token' };

const mockClient = {
  createSpace: jest.fn(),
  joinSpace: jest.fn(),
  hasGoogle: jest.fn(),
  enterWithGoogle: jest.fn(),
  createWithGoogle: jest.fn(),
  linkGoogle: jest.fn(),
  unlinkGoogle: jest.fn(),
  replaceCode: jest.fn(),
  disconnect: jest.fn(),
  deleteSpace: jest.fn(),
  getTicket: jest.fn(),
};
const mockDevice: { kept: string | null; canWrite: boolean; isOnline: boolean } = {
  kept: null,
  canWrite: true,
  isOnline: true,
};
const mockSync: { state: AppSyncState; retry: jest.Mock; tooLarge?: TooLarge } = {
  state: { status: 'off' },
  retry: jest.fn(),
};

type MockButton = Readonly<{ onPress?: () => void; 'aria-disabled'?: boolean }>;
/** What is on screen now: its texts, its buttons by name, and the one field. */
const mockScreen: {
  texts: string[];
  buttons: Map<string, MockButton>;
  field?: { value: string; error?: string; onChangeText: (text: string) => void };
  close?: () => void;
  /** Outside the dialog. */
  tapOutside?: () => void;
  /** The text in the QR. */
  qr?: string;
  /** What a dialog that is closing still shows. */
  closing: ReactNode[];
  /** The end of a dialog's fade. */
  closed?: () => void;
} = { texts: [], buttons: new Map(), closing: [] };
const mockStorage = { status: 'ok' };
const mockFocusOn = jest.fn();
/** Another screen, or the app in the background. */
const mockMarks = new Map<string, string>();
const mockAway: {
  isFocused: boolean;
  blurs: Set<() => void>;
  appState?: (state: string) => void;
} = { isFocused: true, blurs: new Set() };

jest.mock('@/lib/sync/app-membership', () => {
  let ids = 0;
  const { createMembershipStore, MEMBERSHIP_KEY } =
    jest.requireActual<typeof Membership>('@/lib/sync/membership');
  return {
    appSyncClient: mockClient,
    appMembership: createMembershipStore({
      client: mockClient,
      newId: () => `id-${++ids}`,
      marks: {
        getItem: (key) => mockMarks.get(key) ?? null,
        setItem: (key, value) => void mockMarks.set(key, value),
      },
      storage: {
        getItem: () => mockDevice.kept,
        setItem(key: string, value: string) {
          // The other key only tries whether there is room.
          if (key === MEMBERSHIP_KEY) {
            if (!mockDevice.canWrite) throw new Error('Full');
            mockDevice.kept = value;
          }
        },
        removeItem: async () => void (mockDevice.kept = null),
        watch: () => () => undefined,
      },
    }),
  };
});
/** The trip to Google. The test says how it ends. */
const mockGoogle: {
  result?: SignInResult;
  /** The one that it was started for. */
  place?: string;
  goTo: jest.Mock;
  isSaved: boolean;
  hasLostCode: boolean;
} = { goTo: jest.fn(), isSaved: true, hasLostCode: false };
jest.mock('@/lib/sync/app-google-entry', () => ({
  appGoogleEntry: jest.requireActual<typeof Google>('@/lib/sync/google-entry').createGoogleEntry({
    membership: jest.requireMock('@/lib/sync/app-membership').appMembership,
    signIn: {
      async begin(place) {
        mockGoogle.place = place;
        return 'https://api.test/auth/start';
      },
      end: () => mockGoogle.result,
      noteLostCode: () => void (mockGoogle.hasLostCode = true),
      takeLostCode: () => mockGoogle.hasLostCode,
    },
    isOnline: () => mockDevice.isOnline,
    goTo: (address) => mockGoogle.goTo(address),
    stay: () => undefined,
  }),
}));
jest.mock('@/sync/online', () => ({
  isOnline: () => mockDevice.isOnline,
  watchIsOnline: () => () => undefined,
}));
jest.mock('@/sync/sync-provider', () => ({ useSync: () => mockSync }));
jest.mock('@/components/sync/app-sync', () => ({
  useSyncNotices: () => ({ tooLarge: mockSync.tooLarge }),
}));
const mockMakeBackup = jest.fn();
jest.mock('@/lib/backup/app-backup', () => ({ appBackup: { make: mockMakeBackup } }));
jest.mock('@/store/store-provider', () => ({
  useStorageStatus: () => mockStorage.status,
  useAppStore: () => 'the store',
  useDeviceStorage: () => ({ save: async () => mockGoogle.isSaved }),
}));

const mockPhotos = { left: 0, isFull: false, hasPrevious: false };
jest.mock('@/hooks/use-shown-photo', () => ({
  useMissingPhotos: () => ({ count: 0, state: 'ready' }),
  usePhotosLeft: () => mockPhotos.left,
  useIsPhotoSpaceFull: () => mockPhotos.isFull,
  useHasPreviousPhotos: () => mockPhotos.hasPrevious,
}));

const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: mockInside,
  Image: () => null,
  AppState: {
    addEventListener(_event: string, listener: (state: string) => void) {
      mockAway.appState = listener;
      return { remove: () => undefined };
    },
  },
  AccessibilityInfo: {},
}));
jest.mock('expo-router', () => ({
  useIsFocused: () => mockAway.isFocused,
  useFocusEffect: (effect: () => () => void) =>
    jest.requireActual<typeof React>('react').useEffect(() => {
      const blur = effect();
      mockAway.blurs.add(blur);
      return () => {
        mockAway.blurs.delete(blur);
        blur();
      };
    }, [effect]),
}));
jest.mock('@/lib/focus-on', () => ({ focusOn: mockFocusOn }));
jest.mock('@/components/sync/load-qr-drawing', () => ({ loadQrDrawing: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('@/components/icon', () => ({ Icon: () => null }));
jest.mock('@/components/chef/turnstile-host', () => ({ TurnstileHost: () => null }));
jest.mock('@/components/ui/heading', () => ({ Heading: () => null }));
jest.mock('@/components/ui/hstack', () => ({ HStack: mockInside }));
jest.mock('@/components/ui/vstack', () => ({ VStack: mockInside }));
jest.mock('@/components/ui/text', () => ({
  Text({ children }: Readonly<{ children: string }>) {
    mockScreen.texts.push(children);
    return null;
  },
}));
jest.mock('@/components/ui/button', () => ({
  Button({ children, ...button }: PropsWithChildren<MockButton>) {
    const parts: readonly unknown[] = [children].flat(2);
    for (const part of parts) {
      const label = (part as { props?: { children?: unknown } } | null)?.props?.children; // The text.
      if (typeof label === 'string') mockScreen.buttons.set(label, button);
    }
    return null;
  },
  ButtonText: () => null,
}));
jest.mock('@/components/app-dialog', () => ({
  AppDialog({
    visible,
    title,
    children,
    footer,
    onRequestClose,
    onBackdropPress,
    onClosed,
  }: Readonly<{
    visible: boolean;
    title: string;
    children: ReactNode;
    footer: ReactNode;
    onRequestClose: () => void;
    onBackdropPress?: () => void;
    onClosed: () => void;
  }>) {
    mockScreen.closed = onClosed;
    if (!visible) {
      mockScreen.closing.push(children);
      return null;
    }
    mockScreen.texts.push(title);
    mockScreen.close = onRequestClose;
    mockScreen.tapOutside = onBackdropPress;
    return [children, footer];
  },
}));
jest.mock('@/components/recipes/form-field', () => ({
  FieldError({ message }: Readonly<{ message?: string }>) {
    if (message !== undefined) mockScreen.texts.push(message);
    return null;
  },
  FormField(field: NonNullable<typeof mockScreen.field>) {
    mockScreen.field = field;
    return null;
  },
}));

// Not a normal import, which would run before what the mocks above use.
const { SyncCard } = jest.requireActual<typeof Card>('@/components/sync/sync-card');

let root: ReturnType<typeof createTestRoot>;
let link: Card.SyncLink | undefined;
/** Draws all of it again, so that what is on screen is only what shows now. */
async function draw() {
  mockScreen.texts = [];
  mockScreen.buttons.clear();
  mockScreen.field = undefined;
  mockScreen.qr = undefined;
  mockScreen.close = undefined;
  mockScreen.tapOutside = undefined;
  mockScreen.closing = [];
  await act(async () =>
    root.render(<SyncCard key="card" heading={{ current: null }} link={link} />),
  );
}
async function press(label: string) {
  const button = mockScreen.buttons.get(label);
  if (button?.onPress === undefined) {
    throw new Error(`No button «${label}» in: ${[...mockScreen.buttons.keys()].join(', ')}`);
  }
  await act(async () => button.onPress?.());
  await draw();
}
async function endFade() {
  await act(async () => mockScreen.closed?.());
  await draw();
}
async function closeDialog() {
  await act(async () => mockScreen.close?.());
  await draw();
}
const noteQr = (text: string) => void (mockScreen.qr = text);
/** In the place of the picture. */
function NoteQr({ text }: Readonly<{ text: string }>) {
  noteQr(text);
  return <></>;
}
const strings = es.sync;
const { createDialog, joinDialog, replaceDialog, disconnectDialog, errors } = strings;
const copyCode = jest.requireMock<{ setStringAsync: jest.Mock }>('expo-clipboard').setStringAsync;
const { appMembership } = jest.requireMock<{ appMembership: Membership.MembershipStore }>(
  '@/lib/sync/app-membership',
);
const { appGoogleEntry } = jest.requireMock<{ appGoogleEntry: Google.GoogleEntry }>(
  '@/lib/sync/app-google-entry',
);
const SYNCED: AppSyncState = {
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
};

/** The texts of what a dialog was given to draw. */
function textsIn(node: ReactNode): string[] {
  return [node].flat().flatMap((part) => {
    if (typeof part === 'string') return [part];
    const inside = (part as { props?: { children?: ReactNode } } | null)?.props?.children; // An element.
    return inside === undefined ? [] : textsIn(inside);
  });
}

/** An answer that comes when the test says so. */
function later<Answer>(ask: jest.Mock) {
  let answer: (value: Answer) => void = () => undefined;
  ask.mockReturnValueOnce(new Promise<Answer>((resolve) => (answer = resolve)));
  return async (value: Answer) => {
    await act(async () => answer(value));
    await draw();
  };
}

function endFirstSync() {
  const state = appMembership.getState();
  if (state.status === 'member') state.access.markFirstSyncDone();
}

/** Opens the app again on a device that is in the space, or not. */
async function start({ isMember = false, codeMayBeOld = false, code = CODE } = {}) {
  mockDevice.canWrite = true;
  mockDevice.isOnline = true;
  mockDevice.kept = isMember ? JSON.stringify({ ...ENTRY, code, id: 'id', codeMayBeOld }) : null;
  await act(async () => appMembership.refresh());
  endFirstSync();
  await draw();
}

type Said = NonNullable<Extract<Membership.MembershipState, { status: 'member' }>['google']>;
/** Opens the app with what the device kept, and connects if `google` says what the ticket brings. */
async function startAs(kept: object, google?: Said, said: object = {}) {
  await start();
  mockDevice.kept = JSON.stringify(kept);
  await act(async () => appMembership.refresh());
  endFirstSync();
  const state = appMembership.getState();
  if (google !== undefined && state.status === 'member') {
    mockClient.getTicket.mockResolvedValue({ ticket: 't', serverTime: 1, google, ...said });
    await act(async () => void (await state.access.getTicket(new AbortController().signal)));
  }
  await draw();
}

beforeEach(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: { location: { origin: 'https://app.test' } },
  });
  link = undefined;
  jest.mocked(loadQrDrawing).mockReset().mockResolvedValue(NoteQr);
  jest.useFakeTimers();
  mockMarks.clear();
  mockClient.createSpace.mockReset().mockResolvedValue(ENTRY);
  mockClient.joinSpace.mockReset().mockResolvedValue(ENTRY);
  mockClient.replaceCode.mockReset().mockResolvedValue({ code: NEW_CODE });
  mockClient.hasGoogle.mockReset().mockResolvedValue(false);
  mockClient.enterWithGoogle.mockReset().mockResolvedValue({ token: 'token-G' });
  mockClient.createWithGoogle.mockReset().mockResolvedValue(ENTRY);
  mockGoogle.result = undefined;
  mockGoogle.isSaved = true;
  mockGoogle.hasLostCode = false;
  mockClient.linkGoogle.mockReset().mockResolvedValue({ done: true });
  mockClient.unlinkGoogle.mockReset().mockResolvedValue({ done: true });
  mockGoogle.goTo.mockReset();
  appGoogleEntry.reset();
  mockClient.disconnect.mockReset().mockResolvedValue({ done: true });
  mockClient.deleteSpace.mockReset().mockResolvedValue({ done: true });
  mockClient.getTicket.mockReset();
  mockMakeBackup.mockReset();
  Object.assign(mockPhotos, { left: 0, isFull: false, hasPrevious: false });
  mockSync.state = SYNCED;
  mockSync.retry.mockReset();
  mockStorage.status = 'ok';
  mockAway.isFocused = true;
  mockFocusOn.mockReset();
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
});

/** Only whether Google is on, once for the visit. */
function expectNothingAsked() {
  const { hasGoogle, ...others } = mockClient;
  Object.values(others).forEach((ask) => expect(ask).not.toHaveBeenCalled());
  expect(hasGoogle).toHaveBeenCalledTimes(1);
}

it('asks nothing of the server until the person says so', async () => {
  await start();
  expect(mockScreen.texts).toContain(strings.intro);
  expect(mockScreen.texts).not.toContain(strings.status.synced.title);
  await press(strings.create);
  await press(strings.join).catch(() => undefined);
  expectNothingAsked();
});

describe('creating a code', () => {
  it('shows it, copies it, and then the state', async () => {
    await start();
    await press(strings.create);
    const answer = later<Entry>(mockClient.createSpace);
    await press(createDialog.confirm);
    expect(mockScreen.buttons.get(createDialog.pending)?.['aria-disabled']).toBe(true);
    await answer(ENTRY);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([SHOWN, strings.keepCode, strings.anyoneWithCode]),
    );
    expect(mockScreen.texts).not.toContain(createDialog.notSaved);
    expect(mockScreen.qr).toBe(QR);
    await press(strings.copy);
    expect(copyCode).toHaveBeenLastCalledWith(SHOWN);
    expect(mockScreen.texts).toContain(strings.copied);
    copyCode.mockRejectedValueOnce(new Error('Not allowed'));
    await press(strings.copy);
    expect(mockScreen.texts).toContain(strings.copyFailed);
    await press(strings.done);
    expect(mockScreen.texts).not.toContain(SHOWN);
    expect(mockScreen.texts).toContain(strings.status.synced.title);
  });

  it('creates one space when pressed twice before the button changes', async () => {
    await start();
    await press(strings.create);
    const answer = later<Entry>(mockClient.createSpace);
    const button = mockScreen.buttons.get(createDialog.confirm);
    await act(async () => {
      button?.onPress?.();
      button?.onPress?.();
    });
    await answer(ENTRY);
    expect(mockClient.createSpace).toHaveBeenCalledTimes(1);
    expect(mockScreen.texts).toContain(SHOWN);
  });

  it('says why it failed, and forgets it the next time', async () => {
    await start();
    mockClient.createSpace.mockResolvedValueOnce({ error: 'bot_check' });
    await press(strings.create);
    await press(createDialog.confirm);
    expect(mockScreen.texts).toContain(errors.bot_check);
    expect(errors.bot_check).toContain('conexión');
    await act(async () => mockScreen.close?.());
    await draw();
    await press(strings.create);
    expect(mockScreen.texts).not.toContain(errors.bot_check);
  });

  it('shows the code although the device could not keep it, also if the dialog was closed', async () => {
    await start();
    await press(strings.create);
    const answer = later<Entry>(mockClient.createSpace);
    await press(createDialog.confirm);
    await closeDialog();
    expect(mockScreen.close).toBeUndefined();
    await endFade();
    mockAway.isFocused = false;
    mockDevice.canWrite = false;
    await answer(ENTRY);
    expect(mockScreen.close).toBeUndefined(); // Not over another screen.
    mockAway.isFocused = true;
    await draw();
    expect(mockScreen.texts).toEqual(expect.arrayContaining([SHOWN, createDialog.notSaved]));
    await press(strings.done);
    expect(mockScreen.texts).toContain(strings.intro); // It isn't in the space.
  });
});

describe('joining with a code', () => {
  async function join(text: string) {
    await press(strings.join);
    expect(mockScreen.texts).toContain(joinDialog.combine);
    await act(async () => mockScreen.field?.onChangeText(text));
    await draw();
    await press(joinDialog.confirm);
  }

  it('closes the dialog and shows the state', async () => {
    await start();
    await join(' aaaa ');
    expect(mockClient.joinSpace).toHaveBeenCalledWith(' aaaa ');
    expect(mockScreen.field).toBeUndefined();
    expect(mockScreen.texts).toContain(strings.status.synced.title);
  });

  it.each(['invalid_code', 'code_not_found', 'daily_limit', 'bot_check', 'offline'] as const)(
    'says why it failed: %s',
    async (error) => {
      await start();
      mockClient.joinSpace.mockResolvedValueOnce({ error });
      await join('x');
      expect(mockScreen.field?.error).toBe(errors[error]);
      expect(mockScreen.texts).not.toContain(strings.status.synced.title);
    },
  );

  it('says that the device could not keep it', async () => {
    await start();
    mockDevice.canWrite = false;
    await join('x');
    expect(mockScreen.field?.error).toBe(joinDialog.notSaved);
  });
});

describe('in a space', () => {
  it('says how many photos are only here, also when no more fit', async () => {
    const said = () => mockScreen.texts.filter((text) => /fotos? (por subir|no cabe)/.test(text));
    await start({ isMember: true });
    expect(said()).toEqual([]);
    mockPhotos.left = 600;
    await draw();
    expect(said()).toEqual([
      'Faltan 600 fotos por subir. Por ahora están solo en este dispositivo.',
    ]);
    Object.assign(mockPhotos, { left: 1, isFull: true });
    await draw();
    expect(said()).toEqual([strings.photosDoNotFit(1)]);
    // Out of the space nothing will go up.
    mockSync.state = { status: 'stopped', reason: 'revoked' };
    await draw();
    expect(said()).toEqual([]);
  });

  it('says what becomes of the photos of before, only if there are any', async () => {
    const { leave, delete: deletion } = es.previousPhotos.lostBy;
    await start({ isMember: true });
    await press(strings.disconnect);
    expect(mockScreen.texts).not.toContain(leave);
    mockPhotos.hasPrevious = true;
    await draw();
    expect(mockScreen.texts).toContain(leave);
    await closeDialog();
    await endFade();
    await press(strings.deleteData);
    expect(mockScreen.texts).toContain(deletion);
  });

  it('hides the code until asked', async () => {
    await start({ isMember: true });
    expect(mockScreen.texts).not.toContain(SHOWN);
    await press(strings.showCode);
    expect(mockScreen.texts).toContain(SHOWN);
    expect(mockScreen.qr).toBe(QR);
    await press(strings.hideCode);
    expect(mockScreen.texts).not.toContain(SHOWN);
    expect(mockScreen.qr).toBeUndefined();
  });

  it('says to scan the QR only once it is there', async () => {
    let load: (drawing: typeof NoteQr) => void = () => undefined;
    jest.mocked(loadQrDrawing).mockReturnValueOnce(new Promise((resolve) => (load = resolve)));
    await start({ isMember: true });
    await press(strings.showCode);
    expect(mockScreen.texts).not.toContain(strings.qr.hint);
    await act(async () => load(NoteQr));
    await draw();
    expect(mockScreen.texts).toContain(strings.qr.hint);
  });

  it('says it when the QR can not be loaded, and still shows the code', async () => {
    jest.mocked(loadQrDrawing).mockRejectedValue(new Error('No network'));
    await start({ isMember: true });
    expect(loadQrDrawing).not.toHaveBeenCalled(); // Only for who asks to see it.
    await press(strings.showCode);
    expect(mockScreen.texts).toEqual(expect.arrayContaining([SHOWN, strings.qr.notLoaded]));
  });

  it('tries again when asked', async () => {
    mockSync.state = { status: 'waiting', reason: 'noConnection', retryAt: 1 };
    await start({ isMember: true });
    await press(strings.retry);
    expect(mockSync.retry).toHaveBeenCalledTimes(1);
  });

  it('names the recipe that does not fit', async () => {
    mockSync.state = { status: 'stopped', reason: 'spaceFull' };
    mockSync.tooLarge = { kind: 'recipe', id: 'a', title: 'Sopa' };
    await start({ isMember: true });
    mockSync.tooLarge = undefined;
    expect(mockScreen.texts).toContain('«Sopa» tiene un texto demasiado largo');
    expect(mockScreen.texts).not.toContain(strings.status.stopped.spaceFull.title);
  });

  it('leaves at once, before the server answers, and offers the code first', async () => {
    await start({ isMember: true });
    await press(strings.disconnect);
    expect(mockScreen.texts).toEqual(expect.arrayContaining([disconnectDialog.saveCode, SHOWN]));
    const answer = later(mockClient.disconnect);
    await press(disconnectDialog.confirm);
    expect(mockDevice.kept).toBeNull();
    expect(mockScreen.texts).toEqual(expect.arrayContaining([strings.left, strings.intro]));
    expect(mockScreen.close).toBeUndefined();
    await answer({ done: true });
  });

  it('stays if the person cancels', async () => {
    await start({ isMember: true });
    await press(strings.disconnect);
    await press(strings.cancel);
    expect(mockClient.disconnect).not.toHaveBeenCalled();
    expect(mockDevice.kept).not.toBeNull();
  });

  it('never shows the code of a device that was removed, and offers to leave', async () => {
    mockSync.state = { status: 'stopped', reason: 'revoked' };
    await start({ isMember: true });
    expect(mockScreen.texts).toContain(strings.status.stopped.revoked.title);
    expect(mockScreen.buttons.has(strings.showCode)).toBe(false);
    expect(mockScreen.buttons.has(strings.retry)).toBe(false);
    await press(strings.leaveToJoin);
    expect(mockScreen.texts).toContain(disconnectDialog.revoked);
    expect(mockScreen.texts).not.toContain(SHOWN);
  });

  it('does not show a code that may be old', async () => {
    await start({ isMember: true });
    mockDevice.kept = JSON.stringify({ ...ENTRY, id: 'id', codeMayBeOld: true });
    await act(async () => appMembership.refresh());
    await draw();
    expect(mockScreen.texts).toContain(strings.codeMayBeOld);
    expect(mockScreen.buttons.has(strings.showCode)).toBe(false);
  });
});

describe('deleting the data in the cloud', () => {
  const { deleteDialog, deleteData } = strings;
  const { spaceDeleted, revoked } = strings.status.stopped;
  const DELETED: AppSyncState = { status: 'stopped', reason: 'spaceDeleted' };

  async function ask() {
    await start({ isMember: true });
    await press(deleteData);
  }

  it('says what goes and what stays, asks once, and then is as if it had never synced', async () => {
    await ask();
    const { cloud, devices, pending, behind } = deleteDialog;
    expect(mockScreen.texts).toEqual(expect.arrayContaining([cloud, devices, pending]));
    expect(mockScreen.texts).not.toContain(behind);
    expect(mockClient.deleteSpace).not.toHaveBeenCalled();
    const answer = later(mockClient.deleteSpace);
    await press(deleteDialog.confirm);
    expect(mockScreen.buttons.get(deleteDialog.pendingLabel)?.onPress).toBeUndefined();
    expect(mockDevice.kept).not.toBeNull();
    // The room closes the connection before the answer comes.
    mockSync.state = DELETED;
    await draw();
    expect(mockScreen.buttons.has(deleteDialog.pendingLabel)).toBe(true);
    await answer({ done: true });
    expect(mockClient.deleteSpace.mock.calls).toEqual([[ENTRY.token]]);
    expect(mockDevice.kept).toBeNull();
    expect(mockScreen.close).toBeUndefined();
    expect(mockScreen.texts).toEqual(expect.arrayContaining([strings.deleted, strings.intro]));
    await endFade();
    expect(mockFocusOn).toHaveBeenCalled();
  });

  it('changes nothing if the person cancels', async () => {
    await ask();
    await press(strings.cancel);
    expect(mockClient.deleteSpace).not.toHaveBeenCalled();
    expect(mockDevice.kept).not.toBeNull();
  });

  it('suggests to wait while this device is not up to date', async () => {
    mockSync.state = { ...SYNCED, isWorking: true };
    await ask();
    expect(mockScreen.texts).toContain(deleteDialog.behind);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(true);
  });

  it('is not offered while nothing is saved here, as the cloud may have the only copy', async () => {
    mockStorage.status = 'saveFailed';
    await ask();
    expect(mockScreen.texts).toContain(deleteDialog.notKept);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(false);
  });

  it('is not offered until the first sync is done, even if it stopped, and then it is', async () => {
    mockSync.state = { status: 'waiting', reason: 'noConnection' };
    await start({ isMember: true });
    mockDevice.kept = JSON.stringify({ ...ENTRY, id: 'new here' });
    await act(async () => appMembership.refresh());
    await draw();
    await press(deleteData);
    expect(mockScreen.texts).toContain(deleteDialog.firstSync);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(false);
    endFirstSync();
    mockSync.state = SYNCED;
    await draw();
    expect(mockScreen.texts).not.toContain(deleteDialog.firstSync);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(true);
  });

  it('makes a backup first if asked, once the dialog is off the screen', async () => {
    await ask();
    await press(es.backup.save);
    expect(mockMakeBackup).not.toHaveBeenCalled();
    expect(mockScreen.close).toBeUndefined();
    await endFade();
    expect(mockMakeBackup.mock.calls).toEqual([['the store']]);
    expect(mockClient.deleteSpace).not.toHaveBeenCalled();
  });

  it('asks nothing without a network, and says so', async () => {
    await ask();
    mockDevice.isOnline = false;
    await press(deleteDialog.confirm);
    expect(mockScreen.texts).toContain(deleteDialog.errors.notAsked);
    expect(mockClient.deleteSpace).not.toHaveBeenCalled();
  });

  it('says that it does not know when no answer comes, also if it was closed, and asks again', async () => {
    await ask();
    const answer = later(mockClient.deleteSpace);
    await press(deleteDialog.confirm);
    await closeDialog();
    await endFade();
    await answer({ error: 'offline' });
    expect(mockScreen.texts).toContain(deleteDialog.errors.unknown);
    expect(mockDevice.kept).not.toBeNull();
    await press(deleteDialog.confirm);
    expect(mockScreen.texts).toContain(strings.deleted);
  });

  it('knows that it was done, without an answer, when the room says so', async () => {
    await ask();
    mockClient.deleteSpace.mockResolvedValueOnce({ error: 'offline' });
    await press(deleteDialog.confirm);
    mockSync.state = DELETED;
    await draw();
    expect(mockScreen.texts).toContain(spaceDeleted.detail);
    expect(mockScreen.texts).not.toContain(deleteDialog.errors.unknown);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(false);
  });

  it('does not say that it was done when the server says that it is not, and lets it ask again', async () => {
    const { errors: failures, confirm, behind } = deleteDialog;
    await ask();
    const answer = later(mockClient.deleteSpace);
    await press(confirm);
    mockSync.state = DELETED; // The room closes the connection before it touches the database.
    await draw();
    await answer({ error: 'unavailable' });
    expect(mockScreen.texts).toContain(failures.notFinished);
    expect(mockScreen.texts).not.toContain(behind);
    await press(strings.close);
    await endFade();
    await press(deleteData); // The card offers it too, and the dialog still knows how it went.
    expect(mockScreen.texts).toContain(failures.notFinished);
    mockClient.deleteSpace.mockResolvedValueOnce({ error: 'offline' });
    await press(confirm);
    expect(mockScreen.texts).toContain(failures.unknown); // Still not done, as far as it knows.
    await press(confirm);
    expect(mockDevice.kept).toBeNull();
    expect(mockScreen.texts).toContain(strings.deleted);
  });

  it('is done once the server no longer knows the device that asks again', async () => {
    await ask();
    mockSync.state = DELETED;
    mockClient.deleteSpace.mockResolvedValueOnce({ error: 'unavailable' });
    await press(deleteDialog.confirm);
    mockClient.deleteSpace.mockResolvedValueOnce({ error: 'revoked' });
    await press(deleteDialog.confirm);
    expect(mockScreen.texts).toContain(spaceDeleted.title);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(false);
    await press(strings.close);
    expect(mockScreen.buttons.has(deleteData)).toBe(false);
  });

  /** Another tab leaves the space and enters a new one. */
  async function changeSpaceInAnotherTab() {
    mockDevice.kept = JSON.stringify({ ...ENTRY, id: 'new', token: 'NEW-token' });
    await act(async () => appMembership.refresh());
    endFirstSync();
    mockSync.state = SYNCED;
    await draw();
  }
  function expectNoQuestion() {
    expect(mockScreen.close).toBeUndefined();
    expect(mockScreen.texts).not.toContain(deleteDialog.errors.notFinished);
    expect(mockClient.deleteSpace.mock.calls).not.toContainEqual(['NEW-token']);
  }
  /** Only a new question can be about the new space. */
  async function askAboutTheNewOne() {
    await endFade();
    await press(deleteData);
    expect(mockScreen.texts).not.toContain(deleteDialog.errors.notFinished);
    await press(deleteDialog.confirm);
    expect(mockClient.deleteSpace).toHaveBeenLastCalledWith('NEW-token');
  }

  it('offers nothing about a new space when the answer about the old one comes', async () => {
    await ask();
    const answer = later(mockClient.deleteSpace);
    await press(deleteDialog.confirm);
    await closeDialog();
    await endFade();
    await changeSpaceInAnotherTab();
    await press(strings.replaceCode);
    await answer({ error: 'unavailable' });
    expect(mockClient.deleteSpace.mock.calls).toEqual([[ENTRY.token]]);
    expect(mockScreen.texts).toContain(replaceDialog.title); // The dialog in use stays.
    await closeDialog();
    expectNoQuestion();
    await askAboutTheNewOne();
  });

  it('leaves the question about a new space open when the old one is deleted', async () => {
    await ask();
    const answer = later(mockClient.deleteSpace);
    await press(deleteDialog.confirm);
    await changeSpaceInAnotherTab();
    await endFade();
    await press(deleteData);
    await answer({ done: true });
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(true);
    expect(mockScreen.texts).not.toContain(strings.deleted);
  });

  it.each(['that nobody answered', 'that failed'])(
    'closes a question %s if the space changes meanwhile',
    async (which) => {
      await ask();
      if (which === 'that failed') {
        mockClient.deleteSpace.mockResolvedValueOnce({ error: 'unavailable' });
        await press(deleteDialog.confirm);
      }
      await changeSpaceInAnotherTab();
      expectNoQuestion();
      await askAboutTheNewOne();
    },
  );

  /** Another tab leaves the space, which this one finds out from the storage. */
  async function leaveInAnotherTab() {
    mockDevice.kept = null;
    await act(async () => appMembership.refresh());
    await draw();
  }

  it('does not ask again in an open dialog once another tab deleted everything', async () => {
    await ask();
    mockMarks.set(Membership.DELETED_SPACE_KEY, 'id');
    await leaveInAnotherTab(); // This one was hidden, so the room never told it.
    expect(mockScreen.texts).toContain(strings.deleted);
    expect(mockScreen.texts).not.toContain(deleteDialog.cloud);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(false);
  });

  it('does not say that anything was deleted if another tab only left the space', async () => {
    await ask();
    await leaveInAnotherTab();
    expect(mockScreen.texts).toContain(errors.not_member);
    expect(mockScreen.texts).not.toContain(strings.deleted);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(false);
  });

  it('does not say that it was done to a device that was removed', async () => {
    await ask();
    mockClient.deleteSpace.mockResolvedValueOnce({ error: 'revoked' });
    await press(deleteDialog.confirm);
    expect(mockScreen.texts).toContain(deleteDialog.errors.revoked);
    expect(mockScreen.buttons.has(deleteDialog.confirm)).toBe(false);
    expect(mockSync.retry).toHaveBeenCalled();
  });

  it('tells the other devices why, without the old code, and lets them start again', async () => {
    mockSync.state = DELETED;
    await start({ isMember: true });
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([spaceDeleted.title, spaceDeleted.detail]),
    );
    expect(mockScreen.texts).not.toContain(revoked.title);
    for (const label of [strings.showCode, strings.replaceCode, strings.retry, deleteData]) {
      expect(mockScreen.buttons.has(label)).toBe(false);
    }
    await press(strings.disconnect);
    expect(mockScreen.texts).toContain(disconnectDialog.spaceDeleted);
    await press(disconnectDialog.confirm);
    expect(mockScreen.buttons.has(strings.create)).toBe(true);
  });
});

describe('a new code', () => {
  /** The ways to see the old one. */
  function expectNoOldCode() {
    expect(mockScreen.texts).not.toContain(SHOWN);
    expect(mockScreen.qr).not.toBe(QR);
  }
  async function ask() {
    await press(strings.replaceCode);
    await press(replaceDialog.confirm);
  }
  const includes = (part: string) => mockScreen.texts.some((text) => text.includes(part));

  it('says what it does first, and then shows the new code and its QR', async () => {
    await start({ isMember: true });
    await press(strings.showCode);
    await press(strings.copy);
    await press(strings.replaceCode);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([replaceDialog.others, replaceDialog.oldCode]),
    );
    expect(mockClient.replaceCode).not.toHaveBeenCalled();
    const answer = later(mockClient.replaceCode);
    await press(replaceDialog.confirm);
    expect(mockScreen.buttons.get(replaceDialog.pending)?.['aria-disabled']).toBe(true);
    expectNoOldCode();
    await answer({ code: NEW_CODE });
    expectNoOldCode();
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([replaceDialog.doneTitle, NEW_SHOWN, strings.keepCode]),
    );
    expect(mockScreen.texts).not.toContain(replaceDialog.notSaved);
    expect(mockScreen.texts).not.toContain(strings.copied); // That was the old one.
    expect(mockScreen.qr).toBe(NEW_QR);
    await press(strings.done);
    expect(mockScreen.texts).toContain(strings.status.synced.title);
    expect(mockScreen.texts).toContain(NEW_SHOWN);
  });

  it('changes nothing if the person cancels', async () => {
    await start({ isMember: true });
    await press(strings.replaceCode);
    await press(strings.cancel);
    expect(mockClient.replaceCode).not.toHaveBeenCalled();
    expect(mockScreen.buttons.has(strings.showCode)).toBe(true);
  });

  it('asks nothing without a network, so the code is still good', async () => {
    await start({ isMember: true });
    mockDevice.isOnline = false;
    await ask();
    expect(mockClient.replaceCode).not.toHaveBeenCalled();
    expect(mockScreen.texts).toContain(`${errors.not_asked} ${replaceDialog.unchanged}`);
    await press(strings.close);
    await press(strings.showCode);
    expect(mockScreen.texts).toContain(SHOWN);
  });

  it.each(['offline', 'unavailable'] as const)(
    'hides the old code when the answer is lost, and offers another: %s',
    async (error) => {
      await start({ isMember: true });
      await press(strings.showCode);
      mockClient.replaceCode.mockResolvedValueOnce({ error });
      await ask();
      expect(mockScreen.texts).toContain(`${errors[error]} ${replaceDialog.inDoubt}`);
      expectNoOldCode();
      await press(strings.close);
      expect(mockScreen.texts).toContain(strings.codeMayBeOld);
      expect(mockScreen.buttons.has(strings.showCode)).toBe(false);
      expectNoOldCode();
      await act(async () => void jest.advanceTimersByTime(60_000)); // That request has ended.
      await ask();
      expect(mockScreen.texts).toContain(NEW_SHOWN);
      expect(mockScreen.texts).not.toContain(strings.codeMayBeOld);
    },
  );

  it('keeps the old code when the server refused', async () => {
    await start({ isMember: true });
    mockClient.replaceCode.mockResolvedValueOnce({ error: 'daily_limit' });
    await ask();
    expect(mockScreen.texts).toContain(`${errors.daily_limit} ${replaceDialog.unchanged}`);
    await press(strings.close);
    expect(mockScreen.buttons.has(strings.showCode)).toBe(true);
  });

  it('asks for nothing if this device could not keep it', async () => {
    await start({ isMember: true });
    mockDevice.canWrite = false;
    await ask();
    expect(mockClient.replaceCode).not.toHaveBeenCalled();
    expect(mockScreen.texts).toContain(`${errors.storage.browser} ${replaceDialog.unchanged}`);
  });

  it('shows one that this device could not keep, also if the dialog was closed', async () => {
    await start({ isMember: true });
    const answer = later(mockClient.replaceCode);
    await ask();
    await closeDialog();
    await endFade();
    expect(mockScreen.texts).toContain(replaceDialog.pending);
    mockDevice.canWrite = false;
    await answer({ code: NEW_CODE });
    expect(mockScreen.texts).toEqual(expect.arrayContaining([replaceDialog.notSaved, NEW_SHOWN]));
    expect(mockScreen.qr).toBe(NEW_QR);
    await press(strings.done);
    expect(mockScreen.texts).toContain(strings.codeMayBeOld);
    expect(mockScreen.buttons.has(strings.showCode)).toBe(false);
  });

  it('says how it ended if the dialog was closed, and does not ask twice', async () => {
    await start({ isMember: true });
    const answer = later(mockClient.replaceCode);
    await ask();
    await closeDialog();
    await press(strings.disconnect); // It can't leave now.
    expect(mockScreen.buttons.has(replaceDialog.pending)).toBe(true);
    expect(mockScreen.buttons.has(disconnectDialog.confirm)).toBe(false);
    await closeDialog();
    await endFade();
    await answer({ error: 'offline' });
    expect(mockScreen.texts).toContain(`${errors.offline} ${replaceDialog.inDoubt}`);
    expect(mockClient.replaceCode).toHaveBeenCalledTimes(1);
  });

  it.each(['another screen is in view', 'the dialog is still closing'])(
    'waits to be shown while %s',
    async (reason) => {
      await start({ isMember: true });
      const answer = later(mockClient.replaceCode);
      await ask();
      await closeDialog();
      if (reason === 'another screen is in view') {
        await endFade();
        mockAway.isFocused = false;
      }
      await answer({ code: NEW_CODE });
      expect(mockScreen.close).toBeUndefined();
      mockAway.isFocused = true;
      await endFade();
      expect(mockScreen.texts).toEqual(
        expect.arrayContaining([replaceDialog.doneTitle, NEW_SHOWN]),
      );
    },
  );

  it('takes no second press, and does not go with a tap outside once it came', async () => {
    await start({ isMember: true });
    const answer = later(mockClient.replaceCode);
    await ask();
    expect(mockScreen.buttons.get(replaceDialog.pending)?.onPress).toBeUndefined();
    expect(mockScreen.tapOutside).toBeDefined();
    await answer({ code: NEW_CODE });
    expect(mockScreen.tapOutside).toBeUndefined();
  });

  it('starts again without the last answer', async () => {
    await start({ isMember: true });
    mockClient.replaceCode.mockResolvedValueOnce({ error: 'daily_limit' });
    await ask();
    await press(strings.close);
    await press(strings.replaceCode);
    expect(includes(errors.daily_limit)).toBe(false);
    await press(replaceDialog.confirm);
    await press(strings.done);
    await press(strings.replaceCode);
    expect(mockScreen.texts).toContain(replaceDialog.title);
    expect(mockScreen.texts).not.toContain(NEW_SHOWN);
  });

  it('tells a removed device that it is out, and finds out why', async () => {
    await start({ isMember: true });
    mockClient.replaceCode.mockResolvedValueOnce({ error: 'revoked' });
    await ask();
    const { title, detail } = strings.status.stopped.revoked;
    expect(mockScreen.texts).toEqual(expect.arrayContaining([title, detail]));
    expect(mockScreen.buttons.has(replaceDialog.confirm)).toBe(false);
    expect(mockSync.retry).toHaveBeenCalledTimes(1);
    expectNoOldCode();
  });

  it('is saved although the card is gone when it comes', async () => {
    await start({ isMember: true });
    const answer = later(mockClient.replaceCode);
    await ask();
    await act(async () => root.unmount());
    root = createTestRoot();
    await answer({ code: NEW_CODE });
    expect(mockScreen.texts).not.toContain(strings.codeMayBeOld);
    await press(strings.showCode);
    expect(mockScreen.texts).toContain(NEW_SHOWN);
    expect(mockScreen.qr).toBe(NEW_QR);
  });

  it('is not offered to a removed device', async () => {
    mockSync.state = { status: 'stopped', reason: 'revoked' };
    await start({ isMember: true, codeMayBeOld: true });
    expect(mockScreen.buttons.has(strings.replaceCode)).toBe(false);
    expect(mockScreen.texts).not.toContain(strings.codeMayBeOld);
  });

  /** What the next connection finds out. */
  async function serverSaysOld() {
    const kept = appMembership.getState();
    if (kept.status !== 'member') throw new Error('Not a member');
    mockClient.getTicket.mockResolvedValue({ ticket: 't', serverTime: 1, codeIsCurrent: false });
    await act(async () => void (await kept.access.getTicket(new AbortController().signal)));
    await draw();
  }

  /** What another tab does with what the device keeps. */
  async function fromAnotherTab(change: object) {
    mockDevice.kept = JSON.stringify({ ...ENTRY, id: 'id', ...change });
    await act(async () => appMembership.refresh());
    await draw();
  }

  it('is in doubt if another tab asked at the same time', async () => {
    await start({ isMember: true });
    const answer = later(mockClient.replaceCode);
    await ask();
    await fromAnotherTab({ code: 'C'.repeat(28) });
    await answer({ code: NEW_CODE });
    expect(mockScreen.texts).toContain(errors.code_in_doubt);
    expect(mockScreen.texts).not.toContain(NEW_SHOWN);
    expect(mockScreen.qr).toBeUndefined();
    await press(replaceDialog.confirm);
    expect(mockScreen.texts).toContain(NEW_SHOWN);
  });

  it('gives way to a later one, also while it is shown', async () => {
    await start({ isMember: true });
    await ask();
    await fromAnotherTab({ code: NEW_CODE, codeMayBeOld: true });
    expect(mockScreen.texts).not.toContain(NEW_SHOWN);
    expect(mockScreen.texts).toContain(replaceDialog.inDoubt);
    await fromAnotherTab({ code: 'C'.repeat(28) });
    expect(mockScreen.texts).toContain(NEW_SHOWN.replaceAll('B', 'C'));
    expect(mockScreen.texts).not.toContain(NEW_SHOWN);
  });

  it('gives way to a later one also if this device could not keep it', async () => {
    await start({ isMember: true, code: 'E'.repeat(28) });
    const answer = later(mockClient.replaceCode);
    await ask();
    mockDevice.canWrite = false;
    await answer({ code: NEW_CODE });
    expect(mockScreen.texts).toContain(NEW_SHOWN);
    // The next connection says it of the one before, which is no news.
    await serverSaysOld();
    expect(mockScreen.texts).toContain(NEW_SHOWN);
    expect(mockScreen.texts).not.toContain(replaceDialog.isOld);
    mockDevice.canWrite = true;
    const asking = [{ id: 'other', at: Date.now() + 1, isMixed: false }];
    await fromAnotherTab({ code: 'E'.repeat(28), codeMayBeOld: true, asking });
    expect(mockScreen.texts).not.toContain(NEW_SHOWN);
    expect(mockScreen.texts).toContain(replaceDialog.isOld);
  });

  it('is shown once the server says that the one in doubt works', async () => {
    await start({ isMember: true });
    mockClient.replaceCode.mockResolvedValueOnce({ error: 'offline' });
    await ask();
    await press(replaceDialog.confirm);
    expect(mockScreen.texts).toContain(errors.code_in_doubt);
    expect(mockScreen.texts).not.toContain(NEW_SHOWN);
    await fromAnotherTab({ code: NEW_CODE });
    expect(mockScreen.texts).toEqual(expect.arrayContaining([replaceDialog.doneTitle, NEW_SHOWN]));
  });

  it('is needed at once if the server says that the one in doubt is old', async () => {
    // Other than the ones of other tests, as the app remembers which ones are old.
    await start({ isMember: true, code: 'D'.repeat(28), codeMayBeOld: true });
    mockClient.replaceCode.mockResolvedValueOnce({ error: 'offline' });
    await ask();
    expect(mockScreen.texts).toContain(`${errors.offline} ${replaceDialog.inDoubt}`);
    await serverSaysOld();
    expect(mockScreen.texts).toContain(`${errors.offline} ${replaceDialog.isOld}`);
    await press(strings.close);
    expect(mockScreen.texts).toContain(strings.codeIsOld);
    expect(mockScreen.texts).not.toContain(strings.codeMayBeOld);
    expect(mockScreen.buttons.has(strings.replaceCode)).toBe(true);
  });

  it('is said to be old while it is shown, if the server says so', async () => {
    await start({ isMember: true });
    mockClient.replaceCode.mockResolvedValueOnce({ code: 'F'.repeat(28) });
    await ask();
    await serverSaysOld();
    expect(mockScreen.texts).not.toContain(SHOWN.replaceAll('A', 'F'));
    expect(mockScreen.texts).toContain(replaceDialog.isOld);
  });

  it('is not needed if the server says that the one before still works', async () => {
    await start({ isMember: true });
    mockClient.replaceCode.mockResolvedValueOnce({ error: 'offline' });
    await ask();
    await fromAnotherTab({});
    expect(mockScreen.texts).toContain(`${errors.offline} ${replaceDialog.unchanged}`);
    await press(strings.close);
    expect(mockScreen.buttons.has(strings.showCode)).toBe(true);
  });

  it('is not said to be copied when only the one before was', async () => {
    await start({ isMember: true });
    await press(strings.showCode);
    await press(strings.copy);
    expect(mockScreen.texts).toContain(strings.copied);
    await fromAnotherTab({ code: NEW_CODE });
    expect(mockScreen.texts).toContain(NEW_SHOWN);
    expect(mockScreen.texts).not.toContain(strings.copied);
  });

  it('is still shown if another tab disconnects the device', async () => {
    await start({ isMember: true });
    await ask();
    mockDevice.kept = null;
    await act(async () => appMembership.refresh());
    await draw();
    expect(mockScreen.texts).toContain(NEW_SHOWN);
  });

  it('is what the card asks for when the app was closed in the middle', async () => {
    await start({ isMember: true });
    const answer = later(mockClient.replaceCode);
    await ask();
    const { kept } = mockDevice; // What the next start finds.
    await answer({ error: 'offline' });
    await act(async () => root.unmount());
    root = createTestRoot();
    await start();
    mockDevice.kept = kept;
    await act(async () => appMembership.refresh());
    await draw();
    expect(mockScreen.texts).toContain(strings.codeMayBeOld);
    expect(mockScreen.buttons.has(strings.showCode)).toBe(false);
    expectNoOldCode();
    await act(async () => void jest.advanceTimersByTime(60_000)); // That request has ended.
    await ask();
    expect(mockScreen.texts).toContain(NEW_SHOWN);
  });

  it('comes before disconnecting a device whose code is in doubt', async () => {
    await start({ isMember: true, codeMayBeOld: true });
    await press(strings.disconnect);
    expect(mockScreen.texts).toContain(disconnectDialog.codeInDoubt);
    expect(mockScreen.texts).not.toContain(disconnectDialog.saveCode);
    expectNoOldCode();
    expect(mockScreen.buttons.has(disconnectDialog.confirm)).toBe(true);
    await press(strings.replaceCode);
    expect(mockScreen.close).toBeUndefined(); // Never two dialogs at once.
    await endFade();
    await press(replaceDialog.confirm);
    expect(mockScreen.texts).toContain(NEW_SHOWN);
    expect(mockClient.disconnect).not.toHaveBeenCalled();
    await press(strings.done);
    await endFade();
    expect(mockScreen.close).toBeUndefined();
  });

  it('is not needed to disconnect, also offline', async () => {
    await start({ isMember: true, codeMayBeOld: true });
    mockDevice.isOnline = false;
    mockClient.disconnect.mockResolvedValueOnce({ error: 'offline' });
    await press(strings.disconnect);
    await press(disconnectDialog.confirm);
    expect(mockDevice.kept).toBeNull();
    expect(mockScreen.texts).toContain(strings.left);
    expect(JSON.stringify(mockScreen.closing.map(textsIn))).toContain(disconnectDialog.codeInDoubt);
  });

  it('is not taken for the one of an old link', async () => {
    await start({ isMember: true, codeMayBeOld: true });
    link = { code: SHOWN };
    await draw();
    expect(includes(strings.linkNotUsed.mayBeOld)).toBe(true);
    expect(includes(strings.linkNotUsed.sameCode)).toBe(false);
  });
});

it('reads again what it could not read, before offering to throw it away', async () => {
  await start();
  mockDevice.kept = '{broken';
  await act(async () => appMembership.refresh());
  await draw();
  expect(mockScreen.texts).toContain(strings.unreadable.title);
  await press(strings.retry);
  expect(mockScreen.texts).toContain(strings.unreadable.stillUnreadable);
  mockDevice.kept = JSON.stringify({ ...ENTRY, id: 'id' });
  await press(strings.retry);
  expect(mockScreen.texts).toContain(strings.status.synced.title);
});

it('cancels a join when its dialog is closed, and leaves if it was done', async () => {
  await start();
  await press(strings.join);
  const answer = later<Entry>(mockClient.joinSpace);
  await press(joinDialog.confirm);
  expect(mockScreen.buttons.has(joinDialog.pending)).toBe(true);
  await act(async () => mockScreen.close?.());
  await draw();
  await press(strings.join);
  expect(mockScreen.buttons.has(joinDialog.confirm)).toBe(true); // Not still joining.
  await answer(ENTRY);
  expect(mockClient.disconnect).toHaveBeenCalledWith(ENTRY.token);
  expect(mockDevice.kept).toBeNull();
  expect(mockScreen.field?.error).toBeUndefined();
  expect(mockScreen.texts).toContain(joinDialog.combine); // The dialog that was opened later.
});

it('warns of what was deleted on either side', async () => {
  await start();
  await press(strings.join);
  expect(mockScreen.texts).toContain(joinDialog.deletedBefore);
  expect(joinDialog.deletedBefore).toContain('la eliminaste en ellos, se eliminará aquí');
});

describe('a device that keeps nothing', () => {
  it.each(['memoryOnly', 'refused'])('can not start to sync: %s', async (status) => {
    mockStorage.status = status;
    await start();
    expect(mockScreen.buttons.size).toBe(0);
    const { memoryOnly, refused } = strings.cannotStart;
    expect(mockScreen.texts).toContain(status === 'refused' ? refused.browser : memoryOnly);
  });

  it('is not told of data that can not be read if the browser blocks them all', async () => {
    mockStorage.status = 'refused';
    await start();
    mockDevice.kept = '{broken';
    await act(async () => appMembership.refresh());
    await draw();
    expect(mockScreen.buttons.size).toBe(0);
    const { browser } = strings.cannotStart.refused;
    expect(new Set(mockScreen.texts)).toEqual(new Set([browser])); // Also the one read aloud.
  });
});

describe('the code that is shown', () => {
  beforeEach(async () => {
    await start({ isMember: true });
    await press(strings.showCode);
    expect(mockScreen.texts).toContain(SHOWN);
  });

  it('hides when another screen is in view', async () => {
    await act(async () => mockAway.blurs.forEach((blur) => blur()));
    await draw();
    expect(mockScreen.texts).not.toContain(SHOWN);
    expect(mockScreen.qr).toBeUndefined();
  });

  it('hides when the app goes to the background', async () => {
    await act(async () => mockAway.appState?.('active'));
    await draw();
    expect(mockScreen.texts).toContain(SHOWN);
    await act(async () => mockAway.appState?.('background'));
    await draw();
    expect(mockScreen.texts).not.toContain(SHOWN);
    expect(mockScreen.qr).toBeUndefined();
  });
});

describe('the focus', () => {
  it('goes to the card once a dialog is off the screen, if its button is gone', async () => {
    await start();
    await press(strings.join);
    await press(joinDialog.confirm);
    expect(mockFocusOn).not.toHaveBeenCalled(); // The dialog would take it back.
    await endFade();
    expect(mockFocusOn).toHaveBeenCalledTimes(1);
  });

  it('is left to the dialog if its button is still there', async () => {
    await start({ isMember: true });
    await press(strings.disconnect);
    await press(strings.cancel);
    await endFade();
    expect(mockFocusOn).not.toHaveBeenCalled();
  });

  it('goes to the card after «Reintentar», which goes away', async () => {
    mockSync.state = { status: 'waiting', reason: 'noConnection', retryAt: 1 };
    await start({ isMember: true });
    await press(strings.retry);
    expect(mockFocusOn).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ['member', SYNCED, disconnectDialog.message],
  ['revoked', { status: 'stopped', reason: 'revoked' }, disconnectDialog.revoked],
] as const)('keeps saying what it said while it closes: %s', async (_name, state, text) => {
  mockSync.state = state;
  await start({ isMember: true });
  await press(_name === 'member' ? strings.disconnect : strings.leaveToJoin);
  await press(disconnectDialog.confirm);
  expect(mockScreen.texts).toContain(strings.left);
  const closing = JSON.stringify(mockScreen.closing.map(textsIn));
  expect(closing).toContain(text);
  expect(closing).not.toContain(disconnectDialog.unreadable);
});

describe('a link with a code', () => {
  const { linkNotUsed } = strings;
  const OTHER = SHOWN.replaceAll('A', 'B');
  const { fromLink } = joinDialog;
  async function openLink(code: string) {
    link = { code };
    await draw();
  }

  it('fills in the code, says whose it should be, and joins only with a press', async () => {
    await start();
    await openLink(SHOWN);
    expect(mockScreen.field?.value).toBe(SHOWN);
    const inOrder: readonly string[] = [fromLink.title, fromLink.onlyYours, joinDialog.combine];
    expect(mockScreen.texts.filter((text) => inOrder.includes(text))).toEqual(inOrder);
    await act(async () => void (await jest.advanceTimersByTimeAsync(60_000)));
    expectNothingAsked();
    await press(joinDialog.confirm);
    expect(mockClient.joinSpace).toHaveBeenCalledWith(SHOWN);
    expect(mockScreen.texts).toContain(strings.status.synced.title);
    expect(mockScreen.texts).not.toContain(linkNotUsed.sameCode);
  });

  it('opens the dialog once, and leaves nothing for the next time', async () => {
    await start();
    await openLink(SHOWN);
    await act(async () => mockScreen.close?.());
    await draw();
    expect(mockScreen.field).toBeUndefined();
    await press(strings.join);
    expect(mockScreen.field?.value).toBe('');
    expect(mockScreen.texts).toContain(joinDialog.title);
    await openLink(SHOWN); // The same one, opened again by the person.
    expect(mockScreen.field?.value).toBe(SHOWN);
  });

  it('forgets why the last one failed', async () => {
    await start();
    mockClient.joinSpace.mockResolvedValueOnce({ error: 'invalid_code' });
    await openLink('nope');
    await press(joinDialog.confirm);
    expect(mockScreen.field?.error).toBe(errors.invalid_code);
    await openLink(SHOWN);
    expect(mockScreen.field?.error).toBeUndefined();
  });

  it('cancels the join of the last one if it is still going on', async () => {
    await start();
    await openLink(SHOWN);
    const answer = later<Entry>(mockClient.joinSpace);
    await press(joinDialog.confirm);
    await openLink(OTHER);
    await answer(ENTRY);
    expect(mockClient.disconnect).toHaveBeenCalledWith(ENTRY.token);
    expect(mockDevice.kept).toBeNull();
    expect(mockScreen.field?.value).toBe(OTHER); // Its dialog is still open, and can join.
    await press(joinDialog.confirm);
    expect(mockClient.joinSpace).toHaveBeenLastCalledWith(OTHER);
    expect(mockScreen.texts).toContain(strings.status.synced.title);
  });

  it.each([
    ['the same code', SHOWN, linkNotUsed.sameCode],
    ['another code', OTHER, linkNotUsed.otherCode],
  ])('changes nothing on a device that is in a space: %s', async (_name, code, text) => {
    await start({ isMember: true });
    const kept = mockDevice.kept;
    await openLink(code);
    expect(mockScreen.texts).toContain(text);
    expect(mockScreen.field).toBeUndefined();
    expect(mockDevice.kept).toBe(kept);
    expectNothingAsked();
    await press(strings.disconnect);
    expect(mockScreen.texts).not.toContain(text);
  });

  it('does not say that a removed device is connected', async () => {
    mockSync.state = { status: 'stopped', reason: 'revoked' };
    await start({ isMember: true });
    await openLink(SHOWN);
    expect(mockScreen.texts).not.toContain(linkNotUsed.sameCode);
    expect(mockScreen.texts).toContain(strings.status.stopped.revoked.title);
  });

  it('only says why on a device that keeps nothing', async () => {
    mockStorage.status = 'memoryOnly';
    await start();
    await openLink(SHOWN);
    expect(mockScreen.field).toBeUndefined();
    expect(mockScreen.texts).toContain(strings.cannotStart.memoryOnly);
  });
});

describe('a device that got in with Google', () => {
  const startWithoutCode = (google?: Said, kept: object = {}) =>
    startAs({ id: `google-${google}`, token: 'token', ...kept }, google);

  it('has nothing to show, and nothing wrong', async () => {
    await startWithoutCode('this_device');
    expect(mockScreen.texts).toContain(strings.noCode);
    for (const text of [
      strings.codeMayBeOld,
      strings.codeIsOld,
      ...Object.values(strings.noWayBack),
    ]) {
      expect(mockScreen.texts).not.toContain(text);
    }
    expect(mockScreen.buttons.has(strings.showCode)).toBe(false);
  });

  it.each(['none', 'other_device'] as const)(
    'is told that it has no way back when the ticket says %s',
    async (google) => {
      await startWithoutCode(google);
      expect(mockScreen.texts).toContain(strings.noWayBack[google]);
      expect(mockScreen.texts).not.toContain(strings.noCode);
    },
  );

  it('gets a code, once told what that does', async () => {
    await startWithoutCode('this_device');
    await press(strings.replaceCode);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([replaceDialog.others, replaceDialog.anyOldCode]),
    );
    expect(mockScreen.texts).not.toContain(replaceDialog.oldCode);
    expect(mockScreen.texts).not.toContain(replaceDialog.removesGoogle);
    await press(replaceDialog.confirm);
    expect(mockScreen.texts).toContain(NEW_SHOWN);
    expect(mockScreen.texts).not.toContain(replaceDialog.googleRemoved);
    await closeDialog();
    expect(mockScreen.buttons.has(strings.showCode)).toBe(true);
    expect(mockScreen.texts).not.toContain(strings.noCode);
  });

  it('is told that nothing was made when nothing was asked', async () => {
    await startWithoutCode('this_device');
    mockDevice.isOnline = false;
    await press(strings.replaceCode);
    await press(replaceDialog.confirm);
    expect(mockClient.replaceCode).not.toHaveBeenCalled();
    expect(mockScreen.texts).toContain(`${errors.not_asked} ${replaceDialog.noneMade}`);
  });

  it('is shown a first code that it could not keep, although another may replace it', async () => {
    const asking = [{ id: 'other tab', at: Date.now(), isMixed: false }];
    await startWithoutCode('this_device', { asking });
    await press(strings.replaceCode);
    const answer = later(mockClient.replaceCode);
    await press(replaceDialog.confirm);
    mockDevice.canWrite = false;
    await answer({ code: NEW_CODE });
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([NEW_SHOWN, replaceDialog.notSavedInDoubt]),
    );
    expect(mockScreen.texts).not.toContain(replaceDialog.notSaved);
  });

  it('is not told of an old code when no answer comes', async () => {
    await startWithoutCode('this_device');
    mockClient.replaceCode.mockResolvedValue({ error: 'offline' });
    await press(strings.replaceCode);
    await press(replaceDialog.confirm);
    expect(mockScreen.texts).toContain(`${errors.offline} ${replaceDialog.notReceived}`);
    await closeDialog();
    expect(mockScreen.texts).toContain(strings.noCode);
  });

  it.each([
    ['this_device', disconnectDialog.noCodeButGoogle],
    ['none', disconnectDialog.noCode],
    ['other_device', disconnectDialog.noCode],
    [undefined, disconnectDialog.noCode],
  ] as const)('is warned before it leaves, when Google is %s', async (google, text) => {
    mockClient.hasGoogle.mockResolvedValue(true);
    await startWithoutCode(google);
    await press(strings.disconnect);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([text, disconnectDialog.messageWithoutCode]),
    );
    expect(mockScreen.texts).not.toContain(disconnectDialog.message);
    await press(strings.replaceCode);
    await endFade();
    expect(mockScreen.texts).toContain(replaceDialog.title);
    expect(mockClient.disconnect).not.toHaveBeenCalled();
  });

  it('is not told to come back with Google while it is off', async () => {
    await startWithoutCode('this_device');
    await press(strings.disconnect);
    expect(mockScreen.texts).toContain(disconnectDialog.noCode);
    expect(mockScreen.texts).not.toContain(disconnectDialog.noCodeButGoogle);
  });

  it('does not use the code of a link', async () => {
    await startWithoutCode('this_device');
    link = { code: SHOWN };
    await draw();
    expect(mockScreen.texts).toContain(strings.linkNotUsed.otherCode);
  });

  it('is told that Google goes on opening a full space', async () => {
    mockSync.state = { status: 'stopped', reason: 'spaceFull' };
    await startWithoutCode('this_device');
    expect(mockScreen.texts).toContain(strings.fullWithGoogle);
    // One long text is the problem then, not the space.
    mockSync.tooLarge = { kind: 'other' };
    await startWithoutCode('this_device');
    expect(mockScreen.texts).not.toContain(strings.fullWithGoogle);
    mockSync.tooLarge = undefined;
    await startWithoutCode('none');
    expect(mockScreen.texts).not.toContain(strings.fullWithGoogle);
  });

  it.each(['this_device', undefined] as const)(
    'is told that Google goes too when deleting the cloud data (%s)',
    async (google) => {
      await startWithoutCode(google);
      await press(strings.deleteData);
      expect(mockScreen.texts).toContain(strings.deleteDialog.cloudWithGoogle);
      expect(mockScreen.texts).not.toContain(strings.deleteDialog.cloud);
    },
  );

  it('is what a device with a code takes away with a new one, told before and after', async () => {
    await startWithoutCode('other_device', { code: CODE });
    expect(mockScreen.buttons.has(strings.showCode)).toBe(true);
    await press(strings.replaceCode);
    expect(mockScreen.texts).toContain(replaceDialog.removesGoogle);
    mockClient.replaceCode.mockResolvedValue({ code: NEW_CODE, googleRemoved: true });
    await press(replaceDialog.confirm);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([NEW_SHOWN, replaceDialog.googleRemoved]),
    );
    await closeDialog();
    await press(strings.replaceCode);
    expect(mockScreen.texts).not.toContain(replaceDialog.removesGoogle);
  });

  it('says that Google was taken away although it does not know if the code is the last', async () => {
    const asking = [{ id: 'other tab', at: Date.now(), isMixed: false }];
    await startWithoutCode('other_device', { code: CODE, asking });
    mockClient.replaceCode.mockResolvedValue({ code: NEW_CODE, googleRemoved: true });
    await press(strings.replaceCode);
    await press(replaceDialog.confirm);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([errors.code_in_doubt, replaceDialog.googleRemoved]),
    );
  });
});

describe('getting in with Google', () => {
  const { googleDialog } = strings;
  const PROOF = { proof: { grant: 'grant', verifier: 'verifier' } };
  const CAME_BACK = { kind: 'google', grant: 'grant' } as const;

  /** Opens Ajustes on a device that isn't in a space, where Google is on. */
  async function startWithGoogle() {
    mockClient.hasGoogle.mockResolvedValue(true);
    await start();
    await draw();
  }
  /** The page loads again with Google's answer. */
  async function comeBack(result: SignInResult = PROOF) {
    mockGoogle.result = result;
    await act(async () => void (await appGoogleEntry.arrive(CAME_BACK)));
    await draw();
  }

  it('is as if it did not exist while it is off, and asks once for each visit', async () => {
    await start();
    await draw();
    expect(mockScreen.buttons.has(strings.continueWithGoogle)).toBe(false);
    expect(mockScreen.texts).toContain(strings.intro);
    expect(mockClient.hasGoogle).toHaveBeenCalledTimes(1);
  });

  it('says what will happen, saves, and goes to Google', async () => {
    await startWithGoogle();
    expect(mockScreen.texts).toContain(strings.introWithGoogle);
    expect(mockScreen.buttons.has(strings.create)).toBe(true);
    await press(strings.continueWithGoogle);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([
        googleDialog.intro,
        googleDialog.deletedBefore,
        googleDialog.whoEnters,
      ]),
    );
    expect(mockGoogle.goTo).not.toHaveBeenCalled();
    await press(strings.continueWithGoogle);
    expect(mockGoogle.goTo).toHaveBeenCalledWith('https://api.test/auth/start');
    expect(mockScreen.buttons.get(googleDialog.leaving)?.['aria-disabled']).toBe(true);
  });

  it('does not leave while something is not saved', async () => {
    await startWithGoogle();
    mockGoogle.isSaved = false;
    await press(strings.continueWithGoogle);
    await press(strings.continueWithGoogle);
    expect(mockGoogle.goTo).not.toHaveBeenCalled();
    expect(mockScreen.texts).toContain(googleDialog.notLeft);
    expect(mockScreen.buttons.has(strings.continueWithGoogle)).toBe(true);
  });

  it('gets in by itself on the way back, and shows the state', async () => {
    await startWithGoogle();
    const answer = later(mockClient.enterWithGoogle);
    mockGoogle.result = PROOF;
    await act(async () => void appGoogleEntry.arrive(CAME_BACK));
    await draw();
    expect(mockScreen.texts).toContain(googleDialog.entering);
    await answer({ token: 'token-G' });
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([strings.status.synced.title, strings.noCode]),
    );
    expect(mockScreen.texts).not.toContain(googleDialog.entering);
    await endFade();
    expect(mockFocusOn).toHaveBeenCalled();
  });

  it('asks before creating a space, and then shows its code', async () => {
    await startWithGoogle();
    mockClient.enterWithGoogle.mockResolvedValue({ error: 'account_without_space' });
    await comeBack();
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([googleDialog.asking.question, googleDialog.asking.expected]),
    );
    expect(mockClient.createWithGoogle).not.toHaveBeenCalled();
    await press(googleDialog.asking.confirm);
    expect(mockScreen.texts).toEqual(
      expect.arrayContaining([SHOWN, googleDialog.keepCode, strings.status.synced.title]),
    );
    await press(strings.done);
    expect(mockScreen.buttons.has(strings.showCode)).toBe(true);
  });

  it('shows the code also if the dialog was closed before it came', async () => {
    await startWithGoogle();
    mockClient.enterWithGoogle.mockResolvedValue({ error: 'account_without_space' });
    await comeBack();
    const answer = later(mockClient.createWithGoogle);
    await press(googleDialog.asking.confirm);
    await closeDialog();
    await endFade();
    expect(mockScreen.texts).not.toContain(googleDialog.asking.question);
    await answer(ENTRY);
    expect(mockScreen.texts).toEqual(expect.arrayContaining([SHOWN, googleDialog.keepCode]));
  });

  it('says that a creation failed also if the dialog was closed before', async () => {
    await startWithGoogle();
    mockClient.enterWithGoogle.mockResolvedValue({ error: 'account_without_space' });
    await comeBack();
    const answer = later(mockClient.createWithGoogle);
    await press(googleDialog.asking.confirm);
    await closeDialog();
    await endFade();
    await answer({ error: 'bot_check' });
    expect(mockScreen.texts).toContain(errors.bot_check);
    await press(strings.retry);
    expect(mockScreen.texts).toEqual(expect.arrayContaining([SHOWN, googleDialog.keepCode]));
  });

  it('creates nothing if the person cancels, or wants another account', async () => {
    await startWithGoogle();
    mockClient.enterWithGoogle.mockResolvedValue({ error: 'account_without_space' });
    await comeBack();
    await press(googleDialog.asking.otherAccount);
    expect(mockGoogle.goTo).toHaveBeenCalledTimes(1);
    await comeBack();
    await closeDialog();
    expect(mockScreen.texts).toContain(strings.introWithGoogle);
    expect(mockScreen.texts).not.toContain(googleDialog.asking.question);
    expect(mockClient.createWithGoogle).not.toHaveBeenCalled();
    expect(mockDevice.kept).toBeNull();
  });

  it.each(['cancelled', 'failed', 'daily_limit', 'noAnswer', 'notOurs'] as const)(
    'says in the card why nothing came, until the person tries again: %s',
    async (problem) => {
      await startWithGoogle();
      await comeBack({ problem });
      expect(mockScreen.texts).toContain(googleDialog.problems[problem]);
      expect(mockClient.enterWithGoogle).not.toHaveBeenCalled();
      await press(strings.continueWithGoogle);
      expect(mockScreen.texts).toContain(googleDialog.intro);
      expect(mockScreen.texts).not.toContain(googleDialog.problems[problem]);
    },
  );

  it.each(['offline', 'unavailable', 'bot_check'] as const)(
    'tries the same again after %s',
    async (error) => {
      await startWithGoogle();
      mockClient.enterWithGoogle.mockResolvedValueOnce({ error });
      await comeBack();
      expect(mockScreen.texts).toContain(errors[error]);
      await press(strings.retry);
      expect(mockGoogle.goTo).not.toHaveBeenCalled();
      expect(mockScreen.texts).toContain(strings.status.synced.title);
    },
  );

  it('goes to Google again when the sign-in is too old', async () => {
    await startWithGoogle();
    mockClient.enterWithGoogle.mockResolvedValueOnce({ error: 'invalid_grant' });
    await comeBack();
    expect(mockScreen.texts).toContain(errors.invalid_grant);
    await press(strings.continueWithGoogle);
    expect(mockGoogle.goTo).toHaveBeenCalledTimes(1);
  });

  it('uses nothing if another tab got in meanwhile', async () => {
    mockClient.hasGoogle.mockResolvedValue(true);
    await start({ isMember: true });
    await comeBack();
    expect(mockClient.enterWithGoogle).not.toHaveBeenCalled();
    expect(mockScreen.texts).toContain(errors.already_member);
    expect(mockDevice.kept).toContain(CODE);
    // Going to Google again would end here too.
    expect(mockScreen.buttons.has(strings.continueWithGoogle)).toBe(false);
    await press(strings.close);
    expect(mockScreen.texts).not.toContain(errors.already_member);
  });

  it('is a way back for a device that was removed', async () => {
    mockSync.state = { status: 'stopped', reason: 'revoked' };
    mockClient.hasGoogle.mockResolvedValue(true);
    await start({ isMember: true });
    await draw();
    expect(mockScreen.texts).toContain(strings.removedWithGoogle);
    mockSync.state = { status: 'stopped', reason: 'spaceDeleted' };
    await draw();
    expect(mockScreen.texts).not.toContain(strings.removedWithGoogle);
  });
});

describe('Google on a device that is in a space', () => {
  const { googleDialog, unlinkDialog, moving, goBackDialog, spaceMoved, google: said } = strings;
  const { askingMove } = googleDialog;
  const HERE = { id: 'here', code: CODE, token: 'token' };
  const MOVING = { id: 'there', token: 'token-G', previous: HERE };
  const has = (...texts: readonly string[]) =>
    expect(mockScreen.texts).toEqual(expect.arrayContaining(texts));
  const kept = () => JSON.parse(String(mockDevice.kept));

  beforeEach(() => mockClient.hasGoogle.mockResolvedValue(true));

  /** Google's answer for the place `here`. */
  async function comeBack() {
    mockGoogle.result = { proof: { grant: 'grant', verifier: 'verifier' }, place: 'here' };
    await act(async () => void (await appGoogleEntry.arrive({ kind: 'google', grant: 'grant' })));
    await draw();
  }
  /** Comes back with an account that opens another space. */
  async function askToMove(place: object = HERE, google: Said = 'none') {
    await startAs(place, google);
    mockClient.linkGoogle.mockResolvedValue({ error: 'account_has_space' });
    await comeBack();
  }

  it('offers nothing while it is off, or the server has not said', async () => {
    await startAs(HERE);
    expect(mockScreen.buttons.has(strings.continueWithGoogle)).toBe(false);
    mockClient.hasGoogle.mockResolvedValue(false);
    await act(async () => root.unmount());
    root = createTestRoot();
    await startAs(HERE, 'this_device');
    await draw();
    expect(mockScreen.buttons.has(strings.continueWithGoogle)).toBe(false);
    expect(mockScreen.buttons.has(said.unlink)).toBe(false);
  });

  it('says what connecting an account does, and connects it on the way back', async () => {
    await startAs(HERE, 'none');
    has(said.none);
    await press(strings.continueWithGoogle);
    has(googleDialog.introOfMember, googleDialog.whoEnters);
    expect(mockScreen.texts).not.toContain(googleDialog.intro);
    await press(strings.continueWithGoogle);
    expect(mockGoogle.place).toBe('here');
    await comeBack();
    has(googleDialog.doneTitle, googleDialog.linked, said.this_device);
    await press(strings.done);
    expect(mockScreen.texts).not.toContain(googleDialog.linked);
    expect(mockClient.enterWithGoogle).not.toHaveBeenCalled();
    expect(kept()).toEqual(HERE);
  });

  it('takes the account away once the code is safe', async () => {
    await startAs(HERE, 'this_device');
    await press(said.unlink);
    has(unlinkDialog.message, unlinkDialog.saveCode, SHOWN);
    mockClient.unlinkGoogle.mockResolvedValueOnce({ error: 'offline' });
    await press(unlinkDialog.confirm);
    has(errors.offline);
    await press(unlinkDialog.confirm);
    expect(mockScreen.texts).not.toContain(unlinkDialog.message);
    has(said.none);
  });

  it('does not take it away without a code that works, and offers one first', async () => {
    await startAs({ id: 'here', token: 'token' }, 'this_device');
    await press(said.unlink);
    has(unlinkDialog.needsCode);
    expect(mockScreen.buttons.has(unlinkDialog.confirm)).toBe(false);
    await press(strings.replaceCode);
    await endFade();
    has(replaceDialog.others);
    expect(mockClient.unlinkGoogle).not.toHaveBeenCalled();
  });

  it('says what happens to both spaces before moving, with the code to keep', async () => {
    await askToMove();
    has(askingMove.title, askingMove.question, askingMove.others, askingMove.code, SHOWN);
    // On a small phone only the first texts are in view, and the button always is.
    const order = [askingMove.saveCode, SHOWN, askingMove.question].map((text) =>
      mockScreen.texts.indexOf(text),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(mockScreen.texts).not.toContain(askingMove.behind);
    expect(mockClient.enterWithGoogle).not.toHaveBeenCalled();
    await closeDialog();
    expect(kept()).toEqual(HERE);
    expect(mockScreen.texts).not.toContain(askingMove.question);
  });

  it('says when the account that opens it now is another way back', async () => {
    await askToMove(HERE, 'other_device');
    has(askingMove.codeOrAccount);
    expect(mockScreen.texts).not.toContain(askingMove.code);
  });

  it.each([
    ['none', { id: 'here', token: 'token' }],
    ['a doubtful one', { ...HERE, codeMayBeOld: true }],
  ])('says that the old space may be out of reach with this code: %s', async (_name, place) => {
    await askToMove(place);
    has(askingMove.noCode);
    expect(mockScreen.texts).not.toContain(SHOWN);
  });

  it('says that something may stay behind while it is not up to date', async () => {
    mockSync.state = {
      status: 'synced',
      isWorking: true,
      recipesLeft: 3,
      heldUntil: undefined,
      hasProblem: false,
    };
    await askToMove();
    has(askingMove.behind);
  });

  it('moves, and until the first sync ends only offers to go back', async () => {
    await askToMove();
    await press(askingMove.confirm);
    expect(mockScreen.texts).not.toContain(askingMove.question);
    has(moving.title, moving.detail);
    expect(kept()).toMatchObject({ previous: HERE });
    for (const label of [
      strings.disconnect,
      strings.deleteData,
      strings.replaceCode,
      said.unlink,
    ]) {
      expect(mockScreen.buttons.has(label)).toBe(false);
    }
    await press(moving.goBack);
    has(goBackDialog.message, goBackDialog.merged, goBackDialog.deleted);
    await press(goBackDialog.confirm);
    expect(kept()).toMatchObject({ code: CODE, token: 'token' });
    expect(mockScreen.texts).not.toContain(goBackDialog.message);
    expect(mockScreen.texts).not.toContain(moving.title);
    expect(mockScreen.buttons.has(strings.disconnect)).toBe(true);
  });

  it('says why it could not go back, and lets the person try again', async () => {
    await startAs(MOVING);
    await press(moving.goBack);
    mockDevice.canWrite = false;
    await press(goBackDialog.confirm);
    has(errors.storage.browser);
    expect(kept()).toEqual(MOVING);
    mockDevice.canWrite = true;
    await press(goBackDialog.confirm);
    expect(kept()).not.toHaveProperty('previous');
  });

  it('stays, and says why, when the old recipes no longer open here', async () => {
    await startAs(MOVING);
    await press(moving.goBack);
    mockClient.getTicket.mockResolvedValueOnce({ error: 'revoked' });
    await press(goBackDialog.confirm);
    has(strings.oldPlaceGone.inAccount);
    expect(mockScreen.texts).not.toContain(goBackDialog.message);
    expect(kept()).toMatchObject({ token: 'token-G' });
    // Nothing is left to go back to, so the card offers all the rest.
    expect(mockScreen.buttons.has(moving.goBack)).toBe(false);
    await press(strings.disconnect);
    expect(mockScreen.texts).not.toContain(strings.oldPlaceGone.inAccount);
  });

  it.each(['revoked', 'spaceDeleted'] as const)(
    'does not say that it goes on with the account when it can not: %s',
    async (reason) => {
      mockSync.state = { status: 'stopped', reason };
      await startAs(MOVING);
      await press(moving.goBack);
      mockClient.getTicket.mockResolvedValueOnce({ error: 'revoked' });
      await press(goBackDialog.confirm);
      has(strings.oldPlaceGone.removed);
      expect(mockScreen.texts).not.toContain(strings.oldPlaceGone.inAccount);
    },
  );

  it.each(['revoked', 'spaceDeleted', 'spaceFull'] as const)(
    'offers the way back when the move stops for good: %s',
    async (reason) => {
      mockSync.state = { status: 'stopped', reason };
      await startAs(MOVING);
      has(moving.stopped);
      expect(mockScreen.texts).not.toContain(moving.title);
      expect(mockScreen.texts).not.toContain(strings.removedWithGoogle);
      expect(mockScreen.buttons.has(moving.goBack)).toBe(true);
      expect(mockScreen.buttons.has(strings.leaveToJoin)).toBe(false);
    },
  );

  it('closes the question about going back once the move is done', async () => {
    await startAs(MOVING);
    await press(moving.goBack);
    await act(async () => appMembership.finishMove('there'));
    await draw();
    expect(mockScreen.texts).not.toContain(goBackDialog.message);
    expect(kept()).not.toHaveProperty('previous');
  });

  it('says that another device moved, and how to follow it', async () => {
    await startAs(HERE, 'none', { spaceMovedAt: 5 });
    has(spaceMoved.withGoogle);
    expect(mockScreen.texts).not.toContain(said.none);
    expect(mockScreen.buttons.has(strings.continueWithGoogle)).toBe(true);
    mockClient.hasGoogle.mockResolvedValue(false);
    await act(async () => root.unmount());
    root = createTestRoot();
    await startAs({ ...HERE, id: 'here too' }, 'none', { spaceMovedAt: 5 });
    has(spaceMoved.withCode);
    expect(mockScreen.buttons.has(strings.continueWithGoogle)).toBe(false);
  });

  it('tells how to use the account with a new space when this one is full', async () => {
    mockSync.state = { status: 'stopped', reason: 'spaceFull' };
    await startAs(HERE, 'this_device');
    has(strings.fullTakeGoogleAway);
    expect(mockScreen.texts).not.toContain(strings.fullWithGoogle);
  });
});

it('says that the code of a new space may be nowhere, if its answer was lost', async () => {
  const { googleDialog } = strings;
  mockClient.hasGoogle.mockResolvedValue(true);
  await start();
  mockGoogle.hasLostCode = true;
  mockGoogle.result = { proof: { grant: 'grant', verifier: 'verifier' } };
  await act(async () => void (await appGoogleEntry.arrive({ kind: 'google', grant: 'grant' })));
  await draw();
  expect(mockScreen.texts).toEqual(
    expect.arrayContaining([googleDialog.doneTitle, googleDialog.lostCode]),
  );
  await press(strings.done);
  expect(mockScreen.texts).not.toContain(googleDialog.lostCode);
});
