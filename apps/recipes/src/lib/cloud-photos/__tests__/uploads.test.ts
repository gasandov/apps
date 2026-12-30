import { randomUUID } from 'crypto';

import { createAppStore } from '@/store/create-store';
import { photosToSend } from '@/store/recipe-photos';
import { addRecipe } from '@/store/recipes';
import { pastaInput } from '@/store/__tests__/helpers';

import type { UploadAnswer } from '../client';
import { createUploads, type UploadTarget } from '../uploads';

const SPACE = 'space-1';
const NOW = Date.UTC(2027, 0, 1, 20);
const HOUR = 60 * 60_000;
const BYTES = new Uint8Array([1]);

beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['queueMicrotask'] }));
afterEach(() => jest.useRealTimers());
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

function setup(count = 1) {
  const store = createAppStore();
  const deps = { newId: () => randomUUID(), now: () => Date.now() };
  const add = () => {
    const photoId: string = randomUUID();
    addRecipe(store, pastaInput({ photoUri: `photo:${photoId}` }), deps);
    return photoId;
  };
  const photoIds = Array.from({ length: count }, add);
  const sent: string[] = [];
  const state = {
    answer: async (_photoId: string): Promise<UploadAnswer> => 'stored',
    room: true,
    weighings: 0,
    lost: new Set<string>(),
  };
  const onChange = jest.fn();
  const uploads = createUploads({
    store,
    read: async (uri) => (state.lost.has(uri) ? undefined : { full: BYTES, thumbnail: BYTES }),
    inTurn: (_photoId, _signal, action) => action(),
    onChange,
    random: () => 0,
  });
  const target: UploadTarget = {
    spaceId: SPACE,
    send(photoId) {
      sent.push(photoId);
      return state.answer(photoId);
    },
    serverNow: () => Date.now(),
    hasRoom() {
      state.weighings++;
      return state.room;
    },
  };
  return {
    ...{ store, uploads, sent, state, photoIds, onChange, add },
    connect: () => uploads.connect(target),
    rows: () => store.getRowIds('recipePhotos').sort(),
    left: () => photosToSend(store, SPACE, Date.now()).length,
  };
}
const slowly = (answer: UploadAnswer) => async () => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  return answer;
};

it('sends each photo once, one at a time, and tells of it only after the 204', async () => {
  const { sent, state, photoIds, connect, rows, left } = setup(3);
  await pass(HOUR);
  expect(sent).toEqual([]); // Not while there is no space, or its recipes aren't up to date.
  state.answer = slowly('stored');
  connect();
  await pass(50);
  expect([sent.length, rows()]).toEqual([1, []]);
  await pass(60);
  expect([sent.length, rows()]).toEqual([2, [sent[0]]]);
  await pass(HOUR);
  expect([...sent].sort()).toEqual([...photoIds].sort());
  expect([rows(), left()]).toEqual([[...photoIds].sort(), 0]);
});

it('sends no more once the recipes have to sync, and goes on later', async () => {
  const { sent, state, connect } = setup(3);
  state.answer = slowly('stored');
  const pause = connect();
  await pass(50);
  pause();
  await pass(HOUR);
  expect(sent).toHaveLength(1); // The one on its way still ended.
  connect();
  await pass(HOUR);
  expect(sent).toHaveLength(3);
});

it('tells nothing of one that was on its way when this device left the space', async () => {
  const { uploads, state, connect, rows } = setup();
  state.answer = slowly('stored');
  connect();
  await pass(50);
  uploads.leave();
  await pass(HOUR);
  expect(rows()).toEqual([]);
});

it.each(['daily_limit', 'full'] as const)('waits a day or so after %s', async (answer) => {
  const { uploads, sent, state, connect, rows, onChange } = setup(5);
  state.answer = async () => answer;
  connect();
  await pass(3.9 * HOUR); // Until just before the end of the day (UTC).
  expect([sent.length, rows(), uploads.isFull()]).toEqual([1, [], answer === 'full']);
  state.answer = async () => 'stored';
  await pass(24 * HOUR);
  expect([sent.length, rows().length, uploads.isFull()]).toEqual([6, 5, false]);
  expect(onChange).toHaveBeenCalledTimes(answer === 'full' ? 2 : 0);
});

it('sends nothing if its row does not fit among the recipes, which would stop syncing', async () => {
  const { uploads, sent, state, connect } = setup(2);
  state.room = false;
  connect();
  await pass(HOUR);
  expect([sent, uploads.isFull(), state.weighings]).toEqual([[], true, 1]);
});

it('looks at the room once for each few photos', async () => {
  const { sent, state, connect } = setup(25);
  connect();
  await pass(HOUR);
  expect([sent.length, state.weighings]).toEqual([25, 3]);
});

it('does not use up the uploads of the day while the server fails', async () => {
  const { sent, state, connect, rows } = setup(50);
  state.answer = async () => 'unavailable';
  connect();
  await pass(24 * HOUR);
  expect(sent.length).toBeLessThanOrEqual(8);
  state.answer = async () => 'stored';
  await pass(24 * HOUR);
  expect(rows()).toHaveLength(50);
});

it('goes on with the others if one is refused, or its file is gone', async () => {
  const { sent, state, photoIds, connect, rows } = setup(3);
  const [gone, bad, good] = photoIds;
  state.lost.add(`photo:${gone}`);
  state.answer = async (photoId) => (photoId === bad ? 'refused' : 'stored');
  connect();
  await pass(HOUR);
  expect(rows()).toEqual([good]);
  expect(sent).not.toContain(gone);
  expect(sent).toHaveLength(2);
});

it('sends nothing more once this device is out of the space', async () => {
  const { sent, state, connect } = setup(3);
  state.answer = async () => 'revoked';
  connect();
  await pass(48 * HOUR);
  expect(sent).toHaveLength(1);
});

it('sends a photo picked while connected', async () => {
  const { uploads, sent, connect, add } = setup(0);
  connect();
  await pass(HOUR);
  const photoId = add();
  uploads.look();
  await pass(0);
  expect(sent).toEqual([photoId]);
});

it('waits longer and longer if all are refused, and tries others first', async () => {
  const { sent, state, connect, rows } = setup(50);
  state.answer = async () => 'refused';
  connect();
  await pass(0);
  expect(sent).toHaveLength(3);
  await pass(23 * HOUR);
  expect(sent).toHaveLength(3 + 4 + 3); // After 1, 5 and 30 minutes and 2 hours, and then each 6 hours.
  expect(new Set(sent).size).toBe(10);
  const bad = new Set(sent.slice(0, 3));
  state.answer = async (photoId) => (bad.has(photoId) ? 'refused' : 'stored');
  await pass(48 * HOUR);
  expect(rows()).toHaveLength(47); // The three that are bad don't stop the others.
});

it.each([3, 7])('sends the good ones though the first %i are always refused', async (count) => {
  const { sent, state, connect, rows } = setup(20);
  const bad = new Set<string>();
  state.answer = async (photoId) => {
    if (bad.size < count) bad.add(photoId);
    return bad.has(photoId) ? 'refused' : 'stored';
  };
  connect();
  await pass(count === 3 ? 2 * 60_000 : 23 * HOUR);
  expect(rows()).toHaveLength(20 - count);
  expect(sent).toHaveLength(20);
});

it('knows which photos have no files here', async () => {
  const { uploads, state, photoIds, connect, onChange } = setup(2);
  const [gone = '', good = ''] = photoIds;
  state.lost.add(`photo:${gone}`);
  connect();
  await pass(HOUR);
  expect([uploads.isLost(gone), uploads.isLost(good)]).toEqual([true, false]);
  expect(onChange).toHaveBeenCalledTimes(1);
});
