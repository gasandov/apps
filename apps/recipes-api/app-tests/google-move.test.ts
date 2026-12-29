import { expect, it } from 'vitest';
import { hasRecipe, moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import { deleteRecipe } from '@/store/recipes';
import { SYNCED, until } from './device';
import { fillWith, recipe } from './recipes';
import { GOOGLE_ON, useSpaces } from './spaces';

/** Letting an account into a space, and moving a device to the account's: two real rooms. */
const { addApp, signIn, createClient, run } = useSpaces(GOOGLE_ON);
type App = ReturnType<typeof addApp>;

const { signal } = new AbortController();
const HOME = ['Casa Receta 0', 'Casa Receta 1'];
const CLOUD = ['Nube Receta 0', 'Nube Receta 1'];
const recipesOf = (title: string) => fillWith(2, (name) => recipe({ title: `${title} ${name}` }));

const titlesOf = ({ device: { store } }: App) =>
  store
    .getRowIds('recipes')
    .map((id) => store.getCell('recipes', id, 'title'))
    .sort();
const untilHas = (titles: readonly string[], ...apps: readonly App[]) =>
  until(() =>
    apps.forEach((app) => {
      expect(app.device.state).toEqual(SYNCED);
      expect(titlesOf(app)).toEqual([...titles].sort());
    }),
  );
function placeOf({ membership }: App) {
  const state = membership.getState();
  if (state.status !== 'member') throw new Error(`Not in a space: ${state.status}`);
  return state;
}
/** What `MoveCheck` does in the app. */
const finish = (app: App) => app.membership.finishMove(placeOf(app).id);
async function move(app: App, account: string) {
  const proof = await signIn(account);
  const { id } = placeOf(app);
  expect(await app.membership.linkGoogle(proof, id)).toEqual({ error: 'account_has_space' });
  // The same sign-in, once the person says yes.
  return app.membership.moveWithGoogle(proof, id, signal);
}
/** Whether that code still opens a space, and what it has. */
async function openWith(code: string | undefined, titles: readonly string[]) {
  const app = addApp();
  expect(await app.membership.joinSpace(code ?? '')).not.toHaveProperty('error');
  await app.connect();
  await untilHas(titles, app);
}

/** One device in the account's space, and two in a space of their own with a code. */
async function addAll(account: string, client?: ReturnType<typeof createClient>) {
  const owner = addApp({ fill: recipesOf('Nube') });
  await owner.membership.createWithGoogle(await signIn(account));
  const mover = addApp({ fill: recipesOf('Casa'), client });
  expect(await mover.membership.createSpace()).toHaveProperty('code');
  const { code } = placeOf(mover);
  const other = addApp();
  await other.membership.joinSpace(code ?? '');
  await Promise.all([owner, mover, other].map((app) => app.connect()));
  await Promise.all([untilHas(CLOUD, owner), untilHas(HOME, mover, other)]);
  return { owner, mover, other, code };
}

it('joins the recipes of both spaces, and leaves the old one as it was', async () => {
  const { owner, mover, other, code } = await addAll('move');
  expect(await move(mover, 'move')).toEqual({ entered: true });
  expect(placeOf(mover).isMoving).toBe(true);
  finish(mover); // Not yet.
  expect(placeOf(mover).isMoving).toBe(true);
  await mover.connect();
  await untilHas([...HOME, ...CLOUD], owner, mover);
  finish(mover);
  expect(placeOf(mover).isMoving).toBeUndefined();
  expect(placeOf(mover).google).toBe('this_device');
  // The old space no longer has the device that left.
  await until(async () => {
    const { places } = await run('SELECT COUNT(*) AS places FROM sync_devices WHERE by_google = 0');
    expect(places).toBe(1);
  });
  // The other one hears of it the next time that it connects, and keeps what it had.
  expect(placeOf(other).spaceMovedAt).toBeUndefined();
  await other.connect();
  await untilHas(HOME, other);
  expect(placeOf(other).spaceMovedAt).toEqual(expect.any(Number));
  await openWith(code, HOME);
  // It moves too, and then all have the same.
  expect(await move(other, 'move')).toEqual({ entered: true });
  await other.connect();
  await untilHas([...HOME, ...CLOUD], owner, mover, other);
});

it('goes on where it was when the page closes at any step', async () => {
  const client = createClient();
  let isLost = true;
  const { owner, mover } = await addAll('steps', {
    ...client,
    async enterWithGoogle(proof, leaving) {
      const answer = await client.enterWithGoogle(proof, leaving);
      return isLost ? { error: 'offline' } : answer;
    },
  });
  // Before the answer: it is still where it was.
  expect(await move(mover, 'steps')).toEqual({ error: 'offline' });
  mover.restart();
  expect(placeOf(mover)).toMatchObject({ code: expect.any(String) });
  await mover.connect();
  await untilHas(HOME, mover);
  isLost = false;
  expect(await move(mover, 'steps')).toEqual({ entered: true });
  // Before the first sync: in the new one, with a way back.
  mover.restart();
  expect(placeOf(mover).isMoving).toBe(true);
  await mover.connect();
  await untilHas([...HOME, ...CLOUD], owner, mover);
  // After it, before the end.
  mover.restart();
  expect(placeOf(mover).isMoving).toBe(true);
  finish(mover);
  mover.restart();
  expect(placeOf(mover).isMoving).toBeUndefined();
  await mover.connect();
  await untilHas([...HOME, ...CLOUD], owner, mover);
});

it.each(['before', 'after'])('goes back to the old space %s the first sync', async (when) => {
  const { owner, mover, other } = await addAll(`back ${when}`);
  expect(await move(mover, `back ${when}`)).toEqual({ entered: true });
  const isMerged = when === 'after';
  if (isMerged) {
    await mover.connect();
    await untilHas([...HOME, ...CLOUD], owner, mover);
  }
  expect(await mover.membership.goBack(placeOf(mover).id)).toEqual({});
  await mover.connect();
  // What was already joined goes with it, as the person was told.
  await untilHas(isMerged ? [...HOME, ...CLOUD] : HOME, mover, other);
  expect(placeOf(mover)).toMatchObject({ code: expect.any(String) });
  expect(placeOf(mover).isMoving).toBeUndefined();
  // Nobody has to follow it.
  await other.connect();
  await untilHas(titlesOf(mover).map(String), other);
  expect(placeOf(other).google).toBe('none');
  for (const app of [mover, other]) expect(placeOf(app).spaceMovedAt).toBeUndefined();
});

it.each(['for 30 days', 'for good'])(
  'takes along what was deleted %s in the account, as the person was told',
  async (how) => {
    const account = `deleted ${how}`;
    const { owner, mover, other } = await addAll(account);
    // Two devices of the old space: the first one stays in the account, and deletes there.
    expect(await move(other, account)).toEqual({ entered: true });
    await other.connect();
    await untilHas([...HOME, ...CLOUD], owner, other);
    const { store } = other.device;
    const victim = store
      .getRowIds('recipes')
      .find((id) => store.getCell('recipes', id, 'title') === HOME[0]);
    if (victim === undefined) throw new Error('No recipe');
    if (how === 'for good') deleteRecipe(store, victim);
    else moveToRecentlyDeleted(store, victim);
    const isDeleted = (app: App) => () => {
      expect(app.device.state).toEqual(SYNCED);
      expect(hasRecipe(app.device.store, victim)).toBe(false);
      // Whether it can still be recovered.
      expect(app.device.store.hasRow('recipes', victim)).toBe(how !== 'for good');
    };
    await until(isDeleted(owner));

    const stays = addApp();
    await stays.membership.joinSpace(placeOf(mover).code ?? '');
    await stays.connect();
    await untilHas(HOME, stays);
    expect(await move(mover, account)).toEqual({ entered: true });
    await mover.connect();
    await until(isDeleted(mover));
    expect(hasRecipe(stays.device.store, victim)).toBe(true);
    expect(await mover.membership.goBack(placeOf(mover).id)).toEqual({});
    await mover.connect();
    await until(isDeleted(stays));
    if (how === 'for good') return;
    recoverRecipe(stays.device.store, victim);
    await until(() => expect(hasRecipe(mover.device.store, victim)).toBe(true));
  },
);

it('stays in the account when the old space no longer has this device', async () => {
  const { owner, mover, other } = await addAll('replaced');
  expect(await move(mover, 'replaced')).toEqual({ entered: true });
  expect(await other.membership.replaceCode()).toHaveProperty('code');
  expect(await mover.membership.goBack(placeOf(mover).id)).toEqual({ error: 'old_place_gone' });
  expect(placeOf(mover).isMoving).toBeUndefined();
  await mover.connect();
  await untilHas([...HOME, ...CLOUD], owner, mover);
});

it('goes back also from a space that was deleted meanwhile', async () => {
  const { owner, mover } = await addAll('gone');
  expect(await move(mover, 'gone')).toEqual({ entered: true });
  expect(await owner.membership.deleteCloudData(placeOf(owner).id)).toEqual({ deleted: true });
  await mover.connect();
  await until(() => expect(mover.device.state).toMatchObject({ status: 'stopped' }));
  finish(mover);
  expect(await mover.membership.goBack(placeOf(mover).id)).toEqual({});
  await mover.connect();
  await untilHas(HOME, mover);
});

it('lets an account in, which then opens the space, and takes it away again', async () => {
  const app = addApp({ fill: recipesOf('Casa') });
  await app.membership.createSpace();
  await app.connect();
  await untilHas(HOME, app);
  const { id, code } = placeOf(app);
  expect(placeOf(app).google).toBe('none');
  expect(await app.membership.linkGoogle(await signIn('link'), id)).toEqual({ linked: true });
  expect(placeOf(app).google).toBe('this_device');
  const phone = addApp();
  expect(await phone.membership.enterWithGoogle(await signIn('link'), signal)).toEqual({
    entered: true,
  });
  await phone.connect();
  await untilHas(HOME, phone, app);
  expect(await app.membership.linkGoogle(await signIn('another'), id)).toEqual({
    error: 'space_has_account',
  });
  expect(await app.membership.unlinkGoogle(id)).toEqual({});
  expect(await addApp().membership.enterWithGoogle(await signIn('link'), signal)).toEqual({
    error: 'account_without_space',
  });
  await phone.connect();
  await untilHas(HOME, phone);
  expect(placeOf(phone).google).toBe('none');
  await openWith(code, HOME);
});
