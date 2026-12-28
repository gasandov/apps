import {
  addRecipe,
  deleteRecipe,
  getRecipe,
  isFavorite,
  toggleFavorite,
  updateRecipe,
} from '@/store/recipes';
import { pastaInput } from '@/store/__tests__/helpers';
import { deps, now, resetClock } from '@/store/__tests__/sync-helpers';

import type { PickedFile } from '../backup-file';
import {
  type BackupJobOptions,
  type BackupState,
  type ChoosingProblem,
  createBackupJob,
} from '../backup-job';
import * as tools from '../backup-tools';
import { backupOf, fakePhoto, memoryFile, openDevice, sourceOf, zipOf } from './backup-helpers';

jest.mock('@/lib/uuid', () => ({}));

beforeEach(resetClock);

type Bytes = Uint8Array<ArrayBuffer>;
type Device = Awaited<ReturnType<typeof openDevice>>;

/** Something that ends when the test says so. */
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

function setUp(device: Device, options: Partial<BackupJobOptions> = {}) {
  const made: { bytes: Bytes; cancelled: boolean }[] = [];
  const share = jest.fn(async () => undefined);
  const steps: string[] = [];
  const job = createBackupJob({
    loadTools: async () => tools,
    createTarget() {
      const file = memoryFile();
      const target = { bytes: new Uint8Array(), cancelled: false };
      made.push(target);
      return {
        write: file.write,
        async finish() {
          target.bytes = file.bytes();
          return { share };
        },
        cancel: () => void (target.cancelled = true),
      };
    },
    pickFile: async () => undefined,
    photos: device,
    isWeb: true,
    now,
    ...options,
  });
  job.watch(() => {
    const { step } = job.getState();
    if (steps.at(-1) !== step) steps.push(step);
  });
  return { job, made, share, steps };
}

function picked(bytes: Bytes) {
  const file = { name: 'recetas.zip', ...sourceOf(bytes), close: jest.fn() } satisfies PickedFile;
  return { file, pickFile: async () => file };
}

/** The state, which must be in this step. */
function inStep<Step extends BackupState['step']>(
  { getState }: Readonly<{ getState: () => BackupState }>,
  step: Step,
) {
  const state = getState();
  expect(state.step).toBe(step);
  return state as Extract<BackupState, { step: Step }>; // Just checked.
}

async function deviceWith(...titles: string[]) {
  const device = await openDevice();
  const ids = titles.map((title, index) => {
    const photoUri = `photo:${index}`;
    device.photos.set(photoUri, fakePhoto(index + 1));
    return addRecipe(device.store, pastaInput({ title, photoUri }), deps);
  });
  return { ...device, ids };
}

const titlesOn = ({ store }: Device) =>
  store.getRowIds('recipes').map((id) => store.getCell('recipes', id, 'title'));

describe('making a backup', () => {
  it('downloads it on web, and says what it has', async () => {
    const device = await deviceWith('Mole', 'Pozole');
    device.photos.delete('photo:1');
    const { job, made, share, steps } = setUp(device);
    await job.make(device.store);
    const { written, sharing } = inStep(job, 'made');
    expect(written).toEqual({
      recipes: 2,
      recentlyDeleted: 0,
      photos: 1,
      problems: [{ kind: 'photo', name: 'Pozole' }],
    });
    expect(sharing).toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
    expect(steps).toEqual(['making', 'made']);
    expect((await tools.readBackup(sourceOf(made[0]?.bytes ?? new Uint8Array()))).ok).toBe(true);
  });

  it('waits for a press on phones, and can be shared again if that fails', async () => {
    const device = await deviceWith('Mole');
    const { job, share } = setUp(device, { isWeb: false });
    await job.make(device.store);
    expect(inStep(job, 'made').sharing).toBe('notYet');
    expect(share).not.toHaveBeenCalled();
    share.mockRejectedValueOnce(new Error('No sheet'));
    await job.share();
    expect(inStep(job, 'made').sharing).toBe('failed');
    await job.share();
    expect(inStep(job, 'made').sharing).toBe('shared');
  });

  it('opens one sheet, however many presses', async () => {
    const device = await deviceWith('Mole');
    const { job, share } = setUp(device, { isWeb: false });
    await job.make(device.store);
    await Promise.all([job.share(), job.share()]);
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('makes one at a time', async () => {
    const device = await deviceWith('Mole');
    const { job, made, share } = setUp(device);
    await Promise.all([job.make(device.store), job.make(device.store)]);
    job.startRestore();
    inStep(job, 'made');
    expect(made).toHaveLength(1);
    expect(share).toHaveBeenCalledTimes(1);
  });

  it('cancels in the middle, and the next one waits until the last one is tidied up', async () => {
    const device = await deviceWith('Mole');
    const reading = gate();
    const reads = jest.fn(async (uri: string) => {
      await reading.opened;
      return device.photos.get(uri);
    });
    const { job, made, share } = setUp(device, { photos: { ...device, readPhoto: reads } });
    const first = job.make(device.store);
    while (reads.mock.calls.length === 0) await Promise.resolve();
    job.close();
    inStep(job, 'closed');
    const second = job.make(device.store);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(made).toHaveLength(1);
    reading.open();
    await Promise.all([first, second]);
    expect(made.map(({ cancelled }) => cancelled)).toEqual([true, false]);
    expect(made[0]?.bytes).toHaveLength(0); // It stopped writing.
    expect(share).toHaveBeenCalledTimes(1);
    inStep(job, 'made');
  });

  it('says why it could not, and can try again', async () => {
    const device = await deviceWith('Mole');
    const loadTools = jest.fn(async () => tools).mockRejectedValueOnce(new Error('Offline'));
    const createTarget = () => {
      throw new Error('No space');
    };
    const { job } = setUp(device, { loadTools, createTarget });
    await job.make(device.store);
    expect(inStep(job, 'notMade').problem).toBe('notLoaded');
    await job.make(device.store);
    expect(inStep(job, 'notMade').problem).toBe('failed');
  });
});

describe('a backup that was not saved yet', () => {
  it('asks before it is lost, on closing, until it was shared once', async () => {
    const device = await deviceWith('Mole');
    const { job, share } = setUp(device, { isWeb: false });
    await job.make(device.store);
    job.close();
    expect(inStep(job, 'made').asksToClose).toBe(true);
    job.close(); // Back to it.
    expect(inStep(job, 'made').asksToClose).toBe(false);
    share.mockRejectedValueOnce(new Error('No sheet'));
    await job.share();
    job.close();
    expect(inStep(job, 'made').asksToClose).toBe(true);
    await job.share();
    expect(inStep(job, 'made')).toMatchObject({ asksToClose: false, wasShared: true });
    share.mockRejectedValueOnce(new Error('No sheet'));
    await job.share();
    job.close();
    inStep(job, 'closed');

    await job.make(device.store);
    job.closeAnyway();
    inStep(job, 'closed');
  });

  it('stays closed when the sheet answers later', async () => {
    const device = await deviceWith('Mole');
    const { job, share } = setUp(device, { isWeb: false });
    await job.make(device.store);
    const sheet = gate();
    share.mockImplementationOnce(async () => void (await sheet.opened));
    const sharing = job.share();
    job.closeAnyway();
    sheet.open();
    await sharing;
    inStep(job, 'closed');
  });

  it('is thrown away when it was cancelled while it was being finished', async () => {
    const device = await deviceWith('Mole');
    const finishing = gate();
    const share = jest.fn(async () => undefined);
    const cancel = jest.fn();
    const finish = jest.fn(async () => {
      await finishing.opened;
      return { share };
    });
    const createTarget = () => ({ write: async () => undefined, finish, cancel });
    const { job } = setUp(device, { createTarget });
    const making = job.make(device.store);
    while (finish.mock.calls.length === 0) await Promise.resolve();
    job.close();
    finishing.open();
    await making;
    inStep(job, 'closed');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(share).not.toHaveBeenCalled();
  });

  it('has the hour in its name, and counts the photos that are links', async () => {
    const device = await deviceWith('Mole');
    const photoUri = 'https://example.com/a.jpg';
    addRecipe(device.store, pastaInput({ photoUri }), deps);
    const time = new Date(2026, 11, 27, 9, 5).getTime();
    const { job } = setUp(device, { now: () => time });
    await job.make(device.store);
    expect(inStep(job, 'made')).toMatchObject({
      fileName: 'recetas-2026-12-27-0905.zip',
      written: { photos: 1 },
      linkedPhotos: 1,
      lacksPhotos: false,
    });
    job.close();
    addRecipe(device.store, pastaInput(), deps);
    await job.make(device.store);
    expect(inStep(job, 'made')).toMatchObject({ written: { photos: 1 }, lacksPhotos: true });
  });
});

describe('code that does not load', () => {
  const never = () => new Promise<typeof tools>(() => undefined);

  it('does not hold the job when it is cancelled', async () => {
    const device = await deviceWith('Mole');
    const { file, pickFile } = picked(await backupOf(device.store));
    const loadTools = jest.fn(async () => tools);
    loadTools.mockImplementationOnce(never).mockImplementationOnce(never);
    const { job } = setUp(device, { loadTools, pickFile });
    const making = job.make(device.store);
    job.close();
    await making;
    job.startRestore();
    const reading = job.pick(device);
    while (job.getState().step !== 'reading') await Promise.resolve();
    job.close();
    await reading;
    expect(file.close).toHaveBeenCalledTimes(1);
    await job.make(device.store);
    inStep(job, 'made');
  });

  it('counts as a failure after a while', async () => {
    const device = await deviceWith('Mole');
    jest.useFakeTimers();
    const { job } = setUp(device, { loadTools: never });
    const making = job.make(device.store);
    await jest.advanceTimersByTimeAsync(30_000);
    await making;
    jest.useRealTimers();
    expect(inStep(job, 'notMade').problem).toBe('notLoaded');
  });

  it('is not needed again once it was prepared', async () => {
    const device = await deviceWith('Mole');
    const loadTools = jest.fn(async () => tools);
    const { job } = setUp(device, { loadTools });
    job.prepare();
    await Promise.resolve();
    loadTools.mockRejectedValue(new Error('Offline'));
    await job.make(device.store);
    inStep(job, 'made');
  });

  it('still waits for the files of the last one, however many were cancelled since', async () => {
    const device = await deviceWith('Mole');
    const reading = gate();
    const readPhoto = jest.fn(async (uri: string) => {
      await reading.opened;
      return device.photos.get(uri);
    });
    const { job, made } = setUp(device, { photos: { ...device, readPhoto } });
    const first = job.make(device.store);
    while (readPhoto.mock.calls.length === 0) await Promise.resolve();
    job.close();
    const second = job.make(device.store);
    job.close();
    const third = job.make(device.store);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(made).toHaveLength(1);
    reading.open();
    await Promise.all([first, second, third]);
    inStep(job, 'made');
  });
});

describe('restoring a backup', () => {
  it('ends as restored although counting what it did fails', async () => {
    const old = await deviceWith('Mole');
    const device = await openDevice();
    const summarizeRestore = jest.fn(tools.summarizeRestore);
    const { job } = setUp(device, {
      ...picked(await backupOf(old.store, old.readPhoto)),
      loadTools: async () => ({ ...tools, summarizeRestore }),
    });
    job.startRestore();
    await job.pick(device);
    summarizeRestore.mockImplementation(() => {
      throw new Error('A bug');
    });
    await job.restore();
    expect(inStep(job, 'restored')).toMatchObject({ isSaved: true, counts: { new: 1 } });
    expect(titlesOn(device)).toEqual(['Mole']);
  });

  it('writes nothing until the person accepts, then says what it did', async () => {
    const old = await deviceWith('Mole', 'Pozole');
    const { file, pickFile } = picked(await backupOf(old.store, old.readPhoto));
    const phone = await openDevice();
    const { job, steps } = setUp(phone, { pickFile });
    job.startRestore();
    await job.pick(phone);
    const summary = inStep(job, 'summary');
    expect(summary).toMatchObject({ hasChanges: true, counts: { new: 2, photos: 2 } });
    expect(titlesOn(phone)).toEqual([]);
    expect(phone.photos.size).toBe(0);

    await Promise.all([job.restore(), job.restore()]);
    expect(inStep(job, 'restored')).toMatchObject({
      isSaved: true,
      counts: { new: 2, photos: 2 },
      problems: [],
    });
    expect(titlesOn(phone)).toEqual(['Mole', 'Pozole']);
    expect(phone.photos.size).toBe(2);
    expect(file.close).toHaveBeenCalledTimes(1);
    expect(steps).toEqual(['choosing', 'reading', 'summary', 'restoring', 'restored']);
    job.close();
    inStep(job, 'closed');
  });

  it('counts each kind of recipe, and knows when nothing would change', async () => {
    const device = await deviceWith('Older here', 'Newer here', 'Deleted', 'Same');
    const [older = '', newer = '', deleted = ''] = device.ids;
    const before = await backupOf(device.store, device.readPhoto);
    updateRecipe(device.store, older, pastaInput({ title: 'Edited' }), deps);
    const { pickFile } = picked(await backupOf(device.store, device.readPhoto));
    const { job } = setUp(device, { pickFile });
    job.startRestore();
    await job.pick(device);
    expect(inStep(job, 'summary')).toMatchObject({ hasChanges: false, counts: { same: 4 } });
    await job.restore();
    inStep(job, 'summary');
    job.close();

    const other = await openDevice();
    const otherJob = setUp(other, picked(before)).job;
    otherJob.startRestore();
    await otherJob.pick(other);
    await otherJob.restore();
    updateRecipe(other.store, newer, pastaInput({ title: 'Newest' }), deps);
    deleteRecipe(other.store, deleted);
    const late = setUp(other, { pickFile }).job;
    late.startRestore();
    await late.pick(other);
    expect(inStep(late, 'summary').counts).toMatchObject({
      new: 0,
      update: 1,
      newerHere: 1,
      comesBack: 1,
      same: 1,
    });
    await late.restore();
    expect(getRecipe(other.store, older)?.title).toBe('Edited');
    expect(getRecipe(other.store, newer)?.title).toBe('Newest');
  });

  it('restores a favorite of a recipe that is the same here', async () => {
    const device = await deviceWith('Mole');
    const [id = ''] = device.ids;
    const old = await openDevice({ text: device.disk.text });
    toggleFavorite(old.store, id, deps);
    const { job } = setUp(device, picked(await backupOf(old.store)));
    job.startRestore();
    await job.pick(device);
    expect(inStep(job, 'summary')).toMatchObject({
      hasChanges: true,
      counts: { same: 1, favorites: 1, photos: 0 },
    });
    await job.restore();
    expect(inStep(job, 'restored').counts.favorites).toBe(1);
    expect(isFavorite(device.store, id)).toBe(true);
  });

  it.each<[ChoosingProblem, () => Promise<Partial<BackupJobOptions>>]>([
    ['notBackup', async () => picked(new Uint8Array(Buffer.from('Not a ZIP')))],
    [
      'damaged',
      async () => picked((await backupOf((await deviceWith('Mole')).store)).slice(0, 90)),
    ],
    [
      'newerVersion',
      async () =>
        picked(await zipOf({ 'recetas.json': '{"format":"recipes-backup","version":99}' })),
    ],
    [
      'notLoaded',
      async () => ({
        ...picked(await backupOf((await deviceWith('Mole')).store)),
        loadTools: () => Promise.reject(new Error('Offline')),
      }),
    ],
    ['notOpened', async () => ({ pickFile: () => Promise.reject(new Error('In the cloud')) })],
  ])('says that a file is %s and lets the person choose another', async (problem, options) => {
    const device = await openDevice();
    const { job } = setUp(device, await options());
    job.startRestore();
    await job.pick(device);
    expect(inStep(job, 'choosing').problem).toBe(problem);
    expect(titlesOn(device)).toEqual([]);
  });

  it('goes on as if nothing had happened when the picker is closed', async () => {
    const device = await openDevice();
    for (const isWeb of [true, false]) {
      const { job } = setUp(device, { isWeb });
      job.startRestore();
      await job.pick(device);
      expect(job.getState()).toEqual({ step: 'choosing' });
    }
  });

  it('opens the picker in the press itself, and again on web if it never answered', async () => {
    const device = await openDevice();
    const pickFile = jest.fn(() => new Promise<undefined>(() => undefined));
    const web = setUp(device, { pickFile }).job;
    web.startRestore();
    void web.pick(device);
    void web.pick(device);
    expect(pickFile).toHaveBeenCalledTimes(2);

    pickFile.mockClear();
    const phone = setUp(device, { pickFile, isWeb: false }).job;
    phone.startRestore();
    void phone.pick(device);
    void phone.pick(device);
    expect(pickFile).toHaveBeenCalledTimes(1);
    expect(inStep(phone, 'choosing').isOpening).toBe(true);
  });

  it('closes the file when it is cancelled while reading, or once it was read', async () => {
    const device = await openDevice();
    const { file, pickFile } = picked(await backupOf((await deviceWith('Mole')).store));
    const loading = gate();
    const loadTools = async () => {
      await loading.opened;
      return tools;
    };
    const { job } = setUp(device, { pickFile, loadTools });
    job.startRestore();
    const reading = job.pick(device);
    while (job.getState().step !== 'reading') await Promise.resolve();
    job.close();
    loading.open();
    await reading;
    inStep(job, 'closed');
    expect(file.close).toHaveBeenCalledTimes(1);

    job.startRestore();
    await job.pick(device);
    inStep(job, 'summary');
    job.close();
    expect(file.close).toHaveBeenCalledTimes(2);
    expect(titlesOn(device)).toEqual([]);
  });

  it('never closes the file in the middle of a read', async () => {
    const device = await openDevice();
    const bytes = await backupOf((await deviceWith('Mole')).store);
    const slow = gate();
    const source = sourceOf(bytes);
    const reads = jest.fn(async (start: number, length: number) => {
      await slow.opened;
      return source.read(start, length);
    });
    const file = { ...source, name: '', read: reads, close: jest.fn() };
    const { job } = setUp(device, { pickFile: async () => file });
    job.startRestore();
    const reading = job.pick(device);
    while (reads.mock.calls.length === 0) await Promise.resolve();
    job.close();
    expect(file.close).not.toHaveBeenCalled();
    slow.open();
    await reading;
    expect(file.close).toHaveBeenCalledTimes(1);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('closes the file also when it is cancelled in the last read', async () => {
    const device = await openDevice();
    const source = sourceOf(await backupOf((await deviceWith('Mole')).store));
    let reads = 0;
    let closeAt = Infinity;
    const file = {
      ...source,
      name: '',
      async read(start: number, length: number) {
        if (++reads === closeAt) job.close();
        return source.read(start, length);
      },
      close: jest.fn(),
    };
    const { job } = setUp(device, { pickFile: async () => file });
    job.startRestore();
    await job.pick(device);
    job.close();
    closeAt = 2 * reads; // As many as the first time.
    job.startRestore();
    await job.pick(device);
    inStep(job, 'closed');
    expect(file.close).toHaveBeenCalledTimes(2);
  });

  it('says when a recipe gets back the steps that it lost', async () => {
    const device = await deviceWith('Mole');
    const [id = ''] = device.ids;
    const steps = getRecipe(device.store, id)?.steps.length;
    const { job } = setUp(device, picked(await backupOf(device.store, device.readPhoto)));
    device.store.delRow('recipeSteps', device.store.getRowIds('recipeSteps')[0] ?? '');
    job.startRestore();
    await job.pick(device);
    expect(inStep(job, 'summary')).toMatchObject({
      hasChanges: true,
      counts: { same: 0, repaired: 1, photos: 0 },
    });
    await job.restore();
    expect(inStep(job, 'restored').counts.repaired).toBe(1);
    expect(getRecipe(device.store, id)?.steps).toHaveLength(steps ?? 0);
  });

  it('brings only the photos to recipes that came without them, as from sync', async () => {
    const device = await deviceWith('Mole');
    const [id = ''] = device.ids;
    const { job } = setUp(device, picked(await backupOf(device.store, device.readPhoto)));
    device.store.setCell('recipes', id, 'photoUri', '');
    job.startRestore();
    await job.pick(device);
    expect(inStep(job, 'summary')).toMatchObject({
      hasChanges: true,
      counts: { same: 1, photos: 1 },
    });
    await job.restore();
    expect(device.store.getCell('recipes', id, 'photoUri')).toMatch(/^photo:restored/);
  });

  it('can try again when there is no space, and nothing changed', async () => {
    const old = await deviceWith('Mole');
    const { file, pickFile } = picked(await backupOf(old.store, old.readPhoto));
    const device = await openDevice();
    const { job } = setUp(device, { pickFile });
    job.startRestore();
    await job.pick(device);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    device.disk.isFull = true;
    await job.restore();
    expect(inStep(job, 'summary')).toMatchObject({ hasFailed: true, counts: { new: 1 } });
    expect(titlesOn(device)).toEqual([]);
    expect(file.close).not.toHaveBeenCalled();
    device.disk.isFull = false;
    await job.restore();
    expect(inStep(job, 'restored').isSaved).toBe(true);
    expect(titlesOn(device)).toEqual(['Mole']);
  });

  it('says when the recipes are in the app but not saved, and can not be closed before', async () => {
    const old = await deviceWith('Mole');
    const device = await openDevice();
    const restorePhoto = async (bytes: Bytes) => {
      job.close(); // Does nothing by now.
      device.disk.isFull = true;
      return device.restorePhoto(bytes);
    };
    const { job } = setUp(device, {
      ...picked(await backupOf(old.store, old.readPhoto)),
      photos: { ...device, restorePhoto },
    });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    job.startRestore();
    await job.pick(device);
    await job.restore();
    expect(inStep(job, 'restored').isSaved).toBe(false);
    expect(titlesOn(device)).toEqual(['Mole']);
  });

  it('leaves out of the count a photo that could not be kept, and says it', async () => {
    const old = await deviceWith('Mole', 'Pozole');
    const device = await openDevice();
    const restorePhoto = jest.fn(device.restorePhoto).mockResolvedValueOnce(undefined);
    const { job } = setUp(device, {
      ...picked(await backupOf(old.store, old.readPhoto)),
      photos: { ...device, restorePhoto },
    });
    job.startRestore();
    await job.pick(device);
    await job.restore();
    expect(inStep(job, 'restored')).toMatchObject({
      counts: { new: 2, photos: 1 },
      problems: [{ kind: 'photo', name: 'Mole' }],
    });
  });
});
