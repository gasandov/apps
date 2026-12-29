import { expect, it } from 'vitest';
import { SYNCED, until } from './device';
import { fillWith, recipe } from './recipes';
import { GOOGLE_ON, useSpaces } from './spaces';

/** The app's own way in with Google, against the real routes and rooms. Only Google itself is missing. */
const { addApp, signIn, createClient } = useSpaces(GOOGLE_ON);
type App = ReturnType<typeof addApp>;

const { signal } = new AbortController();
const recipesOf = (title: string, count = 2) =>
  fillWith(count, (name) => recipe({ title: `${title} ${name}` }));
const titlesOf = ({ device: { store } }: App) =>
  store
    .getRowIds('recipes')
    .map((id) => store.getCell('recipes', id, 'title'))
    .sort();
const untilSynced = (...apps: readonly App[]) =>
  until(() => apps.forEach(({ device }) => expect(device.state).toEqual(SYNCED)));

/** An app whose space was created with the account, and has its recipes. */
async function addOwner(account: string, title: string) {
  const app = addApp({ fill: recipesOf(title) });
  const created = await app.membership.createWithGoogle(await signIn(account));
  expect(created).toHaveProperty('code');
  await app.connect();
  await untilSynced(app);
  return app;
}

it('joins the recipes of a device to those of the account', async () => {
  expect(await createClient().hasGoogle(signal)).toBe(true);
  const one = await addOwner('ana', 'Mesa');
  const two = addApp({ fill: recipesOf('Patio') });
  expect(await two.membership.enterWithGoogle(await signIn('ana'), signal)).toEqual({
    entered: true,
  });
  await two.connect();
  await until(() => expect(titlesOf(one)).toHaveLength(4));
  await until(() => expect(titlesOf(two)).toEqual(titlesOf(one)));
  await untilSynced(one, two);
  expect(two.membership.getState()).toMatchObject({ google: 'this_device' });
  expect(two.membership.getState()).not.toHaveProperty('code');
  // The next time that it opens it is still there.
  two.restart();
  await two.connect();
  await untilSynced(two);
});

it('creates nothing unasked, and then with the same sign-in', async () => {
  const app = addApp({ fill: recipesOf('Mesa') });
  const proof = await signIn('beto');
  expect(await app.membership.enterWithGoogle(proof, signal)).toEqual({
    error: 'account_without_space',
  });
  expect(app.membership.getState()).toEqual({ status: 'none' });
  expect(await app.membership.createWithGoogle(proof)).toHaveProperty('code');
  expect(await addApp().membership.enterWithGoogle(proof, signal)).toEqual({
    error: 'invalid_grant',
  });
});

it.each(['enter', 'create'] as const)(
  'loses nothing if the answer never comes, or the page closes: %s',
  async (step) => {
    const account = `account-${step}`;
    if (step === 'enter') await addOwner(account, 'Mesa');
    const client = createClient();
    const app = addApp({
      fill: recipesOf('Patio'),
      client: {
        ...client,
        async enterWithGoogle(proof) {
          await client.enterWithGoogle(proof);
          return { error: 'offline' };
        },
        async createWithGoogle(proof) {
          await client.createWithGoogle(proof);
          return { error: 'offline' };
        },
      },
    });
    const proof = await signIn(account);
    const answer =
      step === 'enter'
        ? await app.membership.enterWithGoogle(proof, signal)
        : await app.membership.createWithGoogle(proof);
    expect(answer).toEqual({ error: 'offline' });
    expect(app.membership.getState()).toEqual({ status: 'none' });
    expect(titlesOf(app)).toHaveLength(2);

    // The person signs in again.
    const again = addApp({ fill: recipesOf('Patio'), client });
    expect(await again.membership.enterWithGoogle(proof, signal)).toEqual({
      error: 'invalid_grant',
    });
    expect(await again.membership.enterWithGoogle(await signIn(account), signal)).toEqual({
      entered: true,
    });
    await again.connect();
    await untilSynced(again);
    expect(titlesOf(again)).toHaveLength(step === 'enter' ? 4 : 2);
  },
);

it('stays in with the newest token when two tabs of a browser get in', async () => {
  const one = await addOwner('carla', 'Mesa');
  const client = createClient();
  const first = await signIn('carla');
  const second = await signIn('carla');
  const app = addApp({
    client: {
      ...client,
      async enterWithGoogle(proof) {
        // The other tab is done before this one asks.
        if (proof === second) await otherTab.enterWithGoogle(first, signal);
        return client.enterWithGoogle(proof);
      },
    },
  });
  const otherTab = app.membership;
  app.restart();
  expect(await app.membership.enterWithGoogle(second, signal)).toEqual({ entered: true });
  await app.connect();
  await untilSynced(app, one);
  expect(titlesOf(app)).toEqual(titlesOf(one));
});
