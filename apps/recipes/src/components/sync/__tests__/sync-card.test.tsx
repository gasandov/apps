import type * as React from 'react';
import { act, type PropsWithChildren, type ReactNode } from 'react';

import type * as Card from '@/components/sync/sync-card';
import { es } from '@/i18n/es';
import type { Entry } from '@/lib/sync/client';
import type * as Membership from '@/lib/sync/membership';
import type { TooLarge } from '@/lib/sync/too-large';
import type { AppSyncState } from '@/sync/sync-switch';

import { loadQrDrawing } from '../load-qr-drawing';

import { createTestRoot } from './react-root';

const CODE = 'A'.repeat(28);
const SHOWN = Array.from({ length: 7 }, () => 'AAAA').join('-');
const QR = `https://app.test/settings#sync=${CODE}`;
const ENTRY: Entry = { code: CODE, token: 'token' };

const mockClient = {
  createSpace: jest.fn(),
  joinSpace: jest.fn(),
  replaceCode: jest.fn(),
  disconnect: jest.fn(),
  getTicket: jest.fn(),
};
const mockDevice: { kept: string | null; canWrite: boolean } = { kept: null, canWrite: true };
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
const mockAway: { blur?: () => void; appState?: (state: string) => void } = {};

jest.mock('@/lib/sync/app-membership', () => {
  const { createMembershipStore, MEMBERSHIP_KEY } =
    jest.requireActual<typeof Membership>('@/lib/sync/membership');
  return {
    appMembership: createMembershipStore({
      client: mockClient,
      newId: () => 'id',
      marks: { getItem: () => null, setItem: () => undefined },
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
jest.mock('@/sync/sync-provider', () => ({ useSync: () => mockSync }));
jest.mock('@/components/sync/app-sync', () => ({
  useSyncNotices: () => ({ tooLarge: mockSync.tooLarge }),
}));
jest.mock('@/store/store-provider', () => ({ useStorageStatus: () => mockStorage.status }));

const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: mockInside,
  AppState: {
    addEventListener(_event: string, listener: (state: string) => void) {
      mockAway.appState = listener;
      return { remove: () => undefined };
    },
  },
  AccessibilityInfo: {},
}));
jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  useFocusEffect: (effect: () => () => void) =>
    jest.requireActual<typeof React>('react').useEffect(() => {
      mockAway.blur = effect();
      return mockAway.blur;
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
    onClosed,
  }: Readonly<{
    visible: boolean;
    title: string;
    children: ReactNode;
    footer: ReactNode;
    onRequestClose: () => void;
    onClosed: () => void;
  }>) {
    mockScreen.closed = onClosed;
    if (!visible) {
      mockScreen.closing.push(children);
      return null;
    }
    mockScreen.texts.push(title);
    mockScreen.close = onRequestClose;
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
const noteQr = (text: string) => void (mockScreen.qr = text);
/** In the place of the picture. */
function NoteQr({ text }: Readonly<{ text: string }>) {
  noteQr(text);
  return <></>;
}
const strings = es.sync;
const { createDialog, joinDialog, disconnectDialog, errors } = strings;
const copyCode = jest.requireMock<{ setStringAsync: jest.Mock }>('expo-clipboard').setStringAsync;
const { appMembership } = jest.requireMock<{ appMembership: Membership.MembershipStore }>(
  '@/lib/sync/app-membership',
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

/** Opens the app again on a device that is in the space, or not. */
async function start({ isMember = false } = {}) {
  mockDevice.canWrite = true;
  mockDevice.kept = isMember ? JSON.stringify({ ...ENTRY, id: 'id' }) : null;
  await act(async () => appMembership.refresh());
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
  mockClient.createSpace.mockReset().mockResolvedValue(ENTRY);
  mockClient.joinSpace.mockReset().mockResolvedValue(ENTRY);
  mockClient.disconnect.mockReset().mockResolvedValue({ done: true });
  mockSync.state = SYNCED;
  mockSync.retry.mockReset();
  mockStorage.status = 'ok';
  mockFocusOn.mockReset();
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
});

it('asks nothing of the server until the person says so', async () => {
  await start();
  expect(mockScreen.texts).toContain(strings.intro);
  expect(mockScreen.texts).not.toContain(strings.status.synced.title);
  await press(strings.create);
  await press(strings.join).catch(() => undefined);
  Object.values(mockClient).forEach((ask) => expect(ask).not.toHaveBeenCalled());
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
    await act(async () => mockScreen.close?.());
    await draw();
    expect(mockScreen.close).toBeUndefined();
    mockDevice.canWrite = false;
    await answer(ENTRY);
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

it('warns that recipes deleted here may be deleted in the others', async () => {
  await start();
  await press(strings.join);
  expect(mockScreen.texts).toContain(joinDialog.deletedBefore);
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
    await act(async () => mockAway.blur?.());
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
  const endFade = () => act(async () => mockScreen.closed?.());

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
    Object.values(mockClient).forEach((ask) => expect(ask).not.toHaveBeenCalled());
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
    Object.values(mockClient).forEach((ask) => expect(ask).not.toHaveBeenCalled());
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
