import { createPhotoPicks } from '../photo-picks';
import { releasePickedPhoto } from '../photo-storage';

jest.mock('../photo-storage', () => ({ releasePickedPhoto: jest.fn() }));

const LIMIT_MS = 50;
const NOBODY = Promise.withResolvers<string>().promise; // A browser that never answers.
const later = () => Promise.withResolvers<string | undefined>();

beforeEach(() => jest.clearAllMocks());

it('waits for nothing without a pick, nor once it is shown', async () => {
  const picks = createPhotoPicks();
  expect(await picks.wait(LIMIT_MS)).toEqual({ status: 'ready' });
  await picks.add(Promise.resolve('a'));
  expect(await picks.wait(LIMIT_MS)).toEqual({ status: 'ready', uri: 'a' });
  picks.shown('a');
  expect(await picks.wait(LIMIT_MS)).toEqual({ status: 'ready' });
});

it('takes the last one picked, and frees one before it that comes later', async () => {
  const picks = createPhotoPicks();
  const slow = later();
  const first = picks.add(slow.promise);
  await picks.add(Promise.resolve('b'));
  expect(await picks.wait(LIMIT_MS)).toEqual({ status: 'ready', uri: 'b' });
  slow.resolve('a');
  expect(await first).toBeUndefined();
  expect(releasePickedPhoto).toHaveBeenCalledWith('a');
});

it('still waits for the one before if the last pick was cancelled', async () => {
  const picks = createPhotoPicks();
  const slow = later();
  void picks.add(slow.promise);
  await picks.add(Promise.resolve(undefined));
  const waiting = picks.wait(LIMIT_MS);
  slow.resolve('a');
  expect(await waiting).toEqual({ status: 'ready', uri: 'a' });
});

it('waits only once for one that never comes, and always for a new one', async () => {
  const picks = createPhotoPicks();
  void picks.add(NOBODY);
  expect(await picks.wait(LIMIT_MS)).toEqual({ status: 'late' });
  expect(await picks.wait(LIMIT_MS)).toEqual({ status: 'ready' });
  const slow = later();
  void picks.add(slow.promise);
  const waiting = picks.wait(LIMIT_MS);
  slow.reject(new Error('No'));
  expect(await waiting).toEqual({ status: 'failed' });
});

it('ignores and frees what comes after it is dropped', async () => {
  const picks = createPhotoPicks();
  const slow = later();
  const photo = picks.add(slow.promise);
  picks.drop();
  slow.resolve('a');
  expect(await photo).toBeUndefined();
  expect(releasePickedPhoto).toHaveBeenCalledWith('a');
});
