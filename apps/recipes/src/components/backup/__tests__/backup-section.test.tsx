import { act, type PropsWithChildren, type ReactNode } from 'react';

import type * as Section from '@/components/backup/backup-section';
import { es } from '@/i18n/es';
import type * as Job from '@/lib/backup/backup-job';
import type { PickedFile } from '@/lib/backup/backup-file';
import * as mockTools from '@/lib/backup/backup-tools';
import {
  backupOf,
  fakePhoto,
  memoryFile,
  openDevice,
  sourceOf,
} from '@/lib/backup/__tests__/backup-helpers';
import type { StorageStatus } from '@/store/device-storage';
import { addRecipe } from '@/store/recipes';
import { pastaInput } from '@/store/__tests__/helpers';
import { deps, resetClock } from '@/store/__tests__/sync-helpers';

import { createTestRoot } from '../../sync/__tests__/react-root';

type Device = Awaited<ReturnType<typeof openDevice>>;
type MockButton = Readonly<{ onPress?: () => void; 'aria-disabled'?: boolean }>;

/** What is on screen now. */
const mockScreen: {
  texts: string[];
  buttons: Map<string, MockButton>;
  title?: string;
  canClose: boolean;
  spoken: string;
  /** The end of the dialog's fade. */
  closed?: () => void;
} = { texts: [], buttons: new Map(), canClose: false, spoken: '' };
const mockPhone: { device?: Device; file?: PickedFile; share: jest.Mock } = { share: jest.fn() };
const mockSync = { status: 'none', state: { status: 'off' } as object };

const mockFile = memoryFile;
const mockSetParams = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ setParams: mockSetParams }) }));
jest.mock('@/lib/uuid', () => ({}));
jest.mock('@/lib/backup/app-backup', () => ({
  appBackup: jest.requireActual<typeof Job>('@/lib/backup/backup-job').createBackupJob({
    loadTools: async () => mockTools,
    createTarget: () => ({
      write: mockFile().write,
      finish: async () => ({ share: mockPhone.share }),
      cancel: () => undefined,
    }),
    pickFile: async () => mockPhone.file,
    photos: {
      readPhoto: async (uri) => mockPhone.device?.readPhoto(uri),
      restorePhoto: async (bytes) => mockPhone.device?.restorePhoto(bytes),
      removePhoto: () => undefined,
    },
    isWeb: true,
  }),
}));
jest.mock('@/store/store-provider', () => ({
  useAppStore: () => mockPhone.device?.store,
  useDeviceStorage: () => mockPhone.device?.storage,
}));
jest.mock('@/hooks/use-membership', () => ({ useMembership: () => mockSync }));
jest.mock('@/sync/sync-provider', () => ({ useSync: () => mockSync }));

const mockInside = ({ children }: PropsWithChildren) => children;
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, View: mockInside }));
jest.mock('@/components/sync/announcer', () => ({
  Announcer({ text }: Readonly<{ text: string }>) {
    mockScreen.spoken = text;
    return null;
  },
}));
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
    const label = (children as { props?: { children?: unknown } }).props?.children; // The text.
    if (typeof label === 'string') mockScreen.buttons.set(label, button);
    return null;
  },
  ButtonText: () => null,
}));
jest.mock('@/components/app-dialog', () => ({
  AppDialog({
    visible,
    title,
    closeLabel,
    children,
    footer,
    onClosed,
  }: Readonly<{
    visible: boolean;
    title: string;
    closeLabel?: string;
    children: ReactNode;
    footer: ReactNode;
    onClosed: () => void;
  }>) {
    mockScreen.closed = onClosed;
    if (!visible) return null;
    mockScreen.title = title;
    mockScreen.canClose = closeLabel !== undefined;
    return [children, footer];
  },
}));

// Not a normal import, which would run before what the mocks above use.
const { BackupSection } = jest.requireActual<typeof Section>('@/components/backup/backup-section');

const strings = es.backup;
let root: ReturnType<typeof createTestRoot>;
let status: StorageStatus;

/** Draws all of it again, so that what is on screen is only what shows now. */
async function draw() {
  Object.assign(mockScreen, { texts: [], title: undefined, spoken: '' });
  mockScreen.buttons.clear();
  await act(async () => root.render(<BackupSection key={Math.random()} status={status} />));
}
async function press(label: string) {
  const onPress = mockScreen.buttons.get(label)?.onPress;
  if (onPress === undefined) {
    throw new Error(`No button «${label}» in: ${[...mockScreen.buttons.keys()].join(', ')}`);
  }
  await act(async () => {
    onPress();
    await new Promise((resolve) => setTimeout(resolve, 50)); // Making and reading take a moment.
  });
  await draw();
}

async function deviceWith(...titles: string[]) {
  const device = await openDevice();
  device.photos.set('photo:a', fakePhoto());
  titles.forEach((title) =>
    addRecipe(device.store, pastaInput({ title, photoUri: 'photo:a' }), deps),
  );
  return device;
}
async function pickCopyOf(device: Device) {
  const bytes = await backupOf(device.store, device.readPhoto);
  mockPhone.file = { name: 'recetas.zip', ...sourceOf(bytes), close: () => undefined };
}
const texts = () => mockScreen.texts.join('\n');

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resetClock();
  Object.assign(mockSync, { status: 'none', state: { status: 'off' } });
  mockPhone.share.mockReset().mockResolvedValue(undefined);
  status = 'ok';
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it('makes a copy and says what it has, without saying that it is saved', async () => {
  mockPhone.device = await deviceWith('Mole');
  await draw();
  await press(strings.save);
  expect(mockScreen.title).toBe(strings.made.title);
  expect(texts()).toContain('Tiene 1 receta y 1 foto.');
  expect(texts()).toContain('Revisa que «recetas-');
  expect(mockScreen.spoken).toContain('Tiene 1 receta y 1 foto.');
  mockPhone.share.mockRejectedValueOnce(new Error('Blocked'));
  await press(strings.made.browser.again);
  expect(texts()).toContain(strings.made.browser.failed);
  await press(strings.made.browser.action);
  expect(mockPhone.share).toHaveBeenCalledTimes(3);
  await press(strings.done);
  expect(mockScreen.title).toBeUndefined();
});

it('restores in an empty app: summary, confirmation and result', async () => {
  await pickCopyOf(await deviceWith('Mole', 'Pozole'));
  const phone = await openDevice();
  mockPhone.device = phone;
  await draw();
  await press(strings.restore);
  await press(strings.choosing.choose);
  expect(mockScreen.title).toBe(strings.summary.title);
  expect(texts()).toContain('2 recetas nuevas\n2 fotos nuevas');
  expect(texts()).toContain(strings.summary.nothingDeleted);
  expect(texts()).toContain(strings.summary.joinFirst.message);
  expect(phone.store.getRowIds('recipes')).toHaveLength(0);
  await press(strings.summary.confirm);
  expect(mockScreen.title).toBe(strings.restored.title);
  expect(texts()).toContain('2 recetas nuevas\n2 fotos nuevas');
  expect(phone.store.getRowIds('recipes')).toHaveLength(2);
  await press(strings.done);

  // The same file again.
  await press(strings.restore);
  await press(strings.choosing.choose);
  expect(mockScreen.title).toBe(strings.summary.nothingTitle);
  expect(mockScreen.buttons.has(strings.summary.confirm)).toBe(false);
  // The last one drawn with this name: that of the footer.
  await press(strings.close);
  expect(mockScreen.title).toBeUndefined();
});

it.each([
  ['member', { status: 'synced' }, strings.summary.synced],
  ['member', { status: 'stopped', reason: 'revoked' }, strings.summary.joinFirst.message],
  ['unreadable', { status: 'off' }, undefined],
])('says what it means for the other devices: %s, %o', async (membership, state, note) => {
  Object.assign(mockSync, { status: membership, state });
  await pickCopyOf(await deviceWith('Mole'));
  mockPhone.device = await openDevice();
  await draw();
  await press(strings.restore);
  await press(strings.choosing.choose);
  const notes: readonly string[] = [strings.summary.synced, strings.summary.joinFirst.message];
  expect(mockScreen.texts.filter((text) => notes.includes(text))).toEqual(
    note === undefined ? [] : [note],
  );
  await press(strings.cancel);
});

it('goes to the sync card, once closed, to join before restoring', async () => {
  await pickCopyOf(await deviceWith('Mole'));
  mockPhone.device = await openDevice();
  await draw();
  await press(strings.restore);
  await press(strings.choosing.choose);
  const join = mockScreen.buttons.get(es.sync.join)?.onPress;
  await act(async () => join?.());
  expect(mockSetParams).not.toHaveBeenCalled();
  await act(async () => mockScreen.closed?.());
  await act(async () => mockScreen.closed?.()); // Another dialog, later.
  expect(mockSetParams.mock.calls).toEqual([[{ section: 'sync' }]]);
  expect(mockPhone.device.store.getRowIds('recipes')).toHaveLength(0);
});

it('says what is wrong with a file, and takes another one', async () => {
  mockPhone.device = await openDevice();
  mockPhone.file = { name: 'a', ...sourceOf(new Uint8Array(9)), close: () => undefined };
  await draw();
  await press(strings.restore);
  await press(strings.choosing.choose);
  expect(mockScreen.title).toBe(strings.fileProblems.title);
  expect(texts()).toContain(strings.fileProblems.notBackup);
  expect(mockScreen.spoken).toBe(strings.fileProblems.notBackup);
  await pickCopyOf(await deviceWith('Mole'));
  await press(strings.choosing.chooseAnother);
  expect(mockScreen.title).toBe(strings.summary.title);
  await press(strings.cancel);
  expect(mockPhone.device.store.getRowIds('recipes')).toHaveLength(0);
});

it('only saves a copy if the browser keeps nothing, and neither if saved data can not be read', async () => {
  mockPhone.device = await openDevice();
  status = 'refused';
  await draw();
  expect([...mockScreen.buttons.keys()]).toEqual([strings.save]);
  expect(texts()).toContain(strings.refusedStorage);
  status = 'memoryOnly';
  await draw();
  expect(mockScreen.buttons.size).toBe(0);
  expect(texts()).toBe(strings.unreadableStorage);
});
