import type { PhotoAnswer, PhotoErrorKind, PhotoFile } from '../client';
import { AT_ONCE, createDownloads, type PhotoKeeper } from '../downloads';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const BYTES = new Uint8Array([1]);
const NOON = Date.UTC(2027, 0, 1, 12);

beforeEach(() => jest.useFakeTimers({ now: NOON }));
afterEach(() => jest.useRealTimers());
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const thumbnail = (photoId: string): PhotoFile => ({ photoId, size: 'thumbnail' });

/** A device that lacks some photos, and a server that answers what the test says. */
function setup(...ids: string[]) {
  const here = new Set<string>();
  const state = {
    lacking: ids,
    answer: async (_id: string): Promise<PhotoAnswer> => ({ bytes: BYTES }),
    keepFails: false,
  };
  const asked: string[] = [];
  const keeper: PhotoKeeper = {
    isKept: async ({ photoId }) => here.has(photoId),
    keep: async ({ photoId }) => {
      if (state.keepFails) throw new Error('Full');
      here.add(photoId);
    },
    inTurn: (_file, _signal, action) => action(),
  };
  const downloads = createDownloads({
    keeper,
    wanted: () => state.lacking.filter((id) => !here.has(id)).map(thumbnail),
    onKept: ({ photoId }) => void here.add(photoId),
    onChange: () => undefined,
    random: () => 0,
  });
  const signals: AbortSignal[] = [];
  const source = {
    ask: ({ photoId }: PhotoFile, signal: AbortSignal) => {
      asked.push(photoId);
      signals.push(signal);
      return state.answer(photoId);
    },
    serverNow: () => Date.now(),
  };
  const refuse = (error: PhotoErrorKind) => (state.answer = async () => ({ error }));
  return {
    ...{ here, state, asked, downloads, signals, refuse, keeper },
    connect: () => downloads.connect(source),
  };
}
const many = (count: number) => Array.from({ length: count }, (_, index) => `p${index}`);

it('gets 900 photos, a few at once, in order and each one once', async () => {
  const { asked, here, state, connect } = setup(...many(900));
  let running = 0;
  let most = 0;
  state.answer = async () => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 200));
    running--;
    return { bytes: BYTES };
  };
  connect();
  await pass(2 * MINUTE);
  expect(here.size).toBe(900);
  expect(asked).toEqual(many(900));
  expect(most).toBe(AT_ONCE);
});

it('asks for nothing until it is connected, nor after, but ends those on their way', async () => {
  const { asked, here, state, downloads, connect } = setup(...many(9));
  downloads.look();
  await pass(HOUR);
  expect(asked).toEqual([]);
  state.answer = async () => {
    await new Promise((resolve) => setTimeout(resolve, SECOND));
    return { bytes: BYTES };
  };
  const disconnect = connect();
  disconnect();
  await pass(HOUR);
  expect([asked.length, here.size]).toEqual([AT_ONCE, AT_ONCE]);
  connect();
  await pass(HOUR);
  expect(here.size).toBe(9);
});

it('drops those on their way when the device leaves the space, and saves none of them', async () => {
  const { asked, here, state, signals, downloads, connect } = setup(...many(9));
  state.answer = async () => {
    await new Promise((resolve) => setTimeout(resolve, SECOND));
    return { bytes: BYTES };
  };
  connect();
  await pass(1);
  downloads.changeSpace();
  expect(signals.every(({ aborted }) => aborted)).toBe(true);
  await pass(HOUR);
  expect([asked.length, here.size]).toEqual([AT_ONCE, 0]);
});

it('does not ask for one that another tab brought', async () => {
  const { asked, keeper, connect } = setup('a', 'b');
  jest.spyOn(keeper, 'isKept').mockImplementation(async ({ photoId }) => photoId === 'a');
  connect();
  await pass(MINUTE);
  expect(asked).toEqual(['b']);
});

/** What may count for the server, in the worst case, with photos that never come. */
it.each([
  ['cut', 60],
  ['not_a_photo', 12],
  ['not_there', 12],
  ['unavailable', 60],
  ['offline', 60],
  ['daily_limit', 6],
  ['old_server', 6],
  ['revoked', 3],
] as const)(
  'asks again little by little after %s: at most %d times in a day',
  async (error, most) => {
    const { asked, refuse, connect } = setup('a', 'b', 'c');
    refuse(error);
    connect();
    await pass(DAY - 1);
    expect(asked.length).toBeGreaterThanOrEqual(3);
    expect(asked.length).toBeLessThanOrEqual(most);
  },
);

it('gets the others when one never comes, whatever the reason', async () => {
  for (const error of ['cut', 'not_a_photo', 'not_there', 'unavailable', 'offline'] as const) {
    const { here, state, connect } = setup(...many(100));
    state.answer = async (id) => (id === 'p0' ? { error } : { bytes: BYTES });
    connect();
    await pass(HOUR);
    expect([error, here.size]).toEqual([error, 99]);
    state.answer = async () => ({ bytes: BYTES });
    await pass(DAY);
    expect([error, here.size]).toEqual([error, 100]);
  }
});

it('waits for the next day of the server after the limit, whatever this clock says', async () => {
  const { asked, here, refuse, state, downloads } = setup('a');
  const ask = async ({ photoId }: PhotoFile) => {
    asked.push(photoId);
    return state.answer(photoId);
  };
  // The server is at 23:00 and this device at 12:00.
  downloads.connect({ ask, serverNow: () => Date.now() + 11 * HOUR });
  await pass(0);
  here.clear();
  refuse('daily_limit');
  downloads.look();
  await pass(HOUR - SECOND);
  expect(asked).toHaveLength(2);
  state.answer = async () => ({ bytes: BYTES });
  await pass(SECOND);
  expect(here.size).toBe(1);
});

it('does not download over and over what does not fit in the device', async () => {
  const { asked, here, state, connect } = setup(...many(9));
  state.keepFails = true;
  connect();
  await pass(5 * HOUR);
  // 10 minutes later, and then every hour.
  expect(asked.length).toBeLessThanOrEqual(6 * AT_ONCE);
  state.keepFails = false;
  await pass(2 * HOUR);
  expect(here.size).toBe(9);
});

it('downloads nothing if the photos of this device can not be read', async () => {
  const { asked, keeper, downloads } = setup('a');
  jest.spyOn(keeper, 'isKept').mockRejectedValue(new Error('Refused'));
  const disconnect = downloads.connect({
    ask: async () => ({ bytes: BYTES }),
    serverNow: () => undefined,
  });
  await pass(HOUR);
  expect(asked).toEqual([]);
  disconnect();
});

it('asks at once when the network is back, and not if it was the server that failed', async () => {
  for (const [error, times] of [
    ['offline', 2],
    ['unavailable', 1],
  ] as const) {
    const { asked, refuse, state, connect } = setup('a', 'b', 'c', 'd');
    refuse(error);
    const disconnect = connect();
    await pass(0);
    disconnect();
    asked.length = 0;
    state.answer = async () => ({ bytes: BYTES });
    connect();
    await pass(0);
    expect([error, asked.length > 0]).toEqual([error, times === 2]);
  }
});

it('asks again for one that someone opens, but not all the time', async () => {
  const { asked, refuse, downloads, connect } = setup('a');
  refuse('not_there');
  connect();
  const open = async () => {
    downloads.askAgain(thumbnail('a'));
    downloads.look();
    await pass(0);
  };
  await pass(0);
  await open();
  expect(asked).toHaveLength(1);
  await pass(MINUTE);
  await open();
  await open();
  expect(asked).toHaveLength(2);
});

it('says whether a photo is on its way', async () => {
  const { refuse, downloads, connect } = setup('a');
  const isComing = () => downloads.isComing(thumbnail('a'));
  expect(isComing()).toBe(false);
  refuse('not_there');
  connect();
  expect(isComing()).toBe(true);
  await pass(0);
  expect(isComing()).toBe(false);
});

it('goes on if the clock is set back a year', async () => {
  const { here, refuse, state, connect } = setup('a');
  refuse('unavailable');
  connect();
  await pass(0);
  state.answer = async () => ({ bytes: BYTES });
  jest.setSystemTime(NOON - 365 * DAY);
  await pass(MINUTE);
  expect(here.size).toBe(1);
});
