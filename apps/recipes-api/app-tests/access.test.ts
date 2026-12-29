import { randomUUID } from 'node:crypto';
import { formatSyncCode } from '@apps/shared';
import { expect, it, vi } from 'vitest';
import { DEVICE_ID_KEY } from '@/lib/chef/device-id';
import type { SyncClient } from '@/lib/sync/client';
import { createMembershipStore, MEMBERSHIP_KEY, type MembershipStore } from '@/lib/sync/membership';
import { hashSecret } from '../src/sync/secrets';
import { DAILY_TICKETS } from '../src/sync/tickets';
import { useSpaces } from './spaces';

const { createClient, address, run } = useSpaces({
  SYNC_CREATE_DEVICE_LIMIT: 1,
  SYNC_JOIN_DEVICE_LIMIT: 2,
});
const { signal } = new AbortController();
const TICKET = {
  ticket: expect.any(String),
  serverTime: expect.any(Number),
  spaceCreatedAt: expect.any(Number),
  google: 'none',
};
/** The same, for a device that sent the code that it keeps. */
const CHECKED = { ...TICKET, codeIsCurrent: true };

function createStorage(kept = new Map<string, string>()) {
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: async (key: string) => void kept.delete(key),
    watch: () => () => {},
  };
}

/** A phone's membership over the real routes. Only its storage is not real. */
function createPhone(client: SyncClient = createClient(), kept?: Map<string, string>) {
  const membership = createMembershipStore({
    client,
    storage: createStorage(kept),
    marks: createStorage(),
    newId: randomUUID,
  });
  return withTickets(membership);
}

function withTickets(membership: MembershipStore) {
  const askTicket = () => {
    const state = membership.getState();
    return state.status === 'member' ? state.access.getTicket(signal) : undefined;
  };
  return { ...membership, askTicket };
}

function codeOf(answer: Readonly<{ code: string }> | Readonly<{ error: string }>): string {
  if ('error' in answer) throw new Error(answer.error);
  return answer.code;
}

it('creates, joins, replaces the code and leaves with the real routes', async () => {
  const one = createPhone();
  const two = createPhone();
  const code = codeOf(await one.createSpace());
  expect(await two.joinSpace(` ${code.toLowerCase().replaceAll('-', ' ')}`)).toEqual({ code });
  expect(await one.askTicket()).toEqual(CHECKED);
  expect(await two.askTicket()).toEqual(CHECKED);

  const newCode = codeOf(await one.replaceCode());
  expect(newCode).not.toBe(code);
  expect(await one.askTicket()).toEqual(CHECKED);
  expect(await two.askTicket()).toEqual({ error: 'revoked' });
  expect(await two.replaceCode()).toEqual({ error: 'revoked' });
  // The server no longer has it, which is what was asked.
  expect(await two.disconnect()).toEqual({ toldServer: true });
  expect(await two.joinSpace(code)).toEqual({ error: 'code_not_found' });
  expect(await createPhone().joinSpace(newCode)).toEqual({ code: newCode });

  expect(await one.disconnect()).toEqual({ toldServer: true });
  expect(one.getState()).toEqual({ status: 'none' });
});

it.each([
  ['did not replace the code', false],
  ['replaced it', true],
])('finds out, after an answer that was lost, that the server %s', async (_case, isDone) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const client = createClient();
  const phone = createPhone({
    ...client,
    async replaceCode(token) {
      if (isDone) await client.replaceCode(token);
      return { error: 'offline' };
    },
  });
  const code = codeOf(await phone.createSpace());
  const other = createPhone();
  await other.joinSpace(code);
  expect(await phone.replaceCode()).toEqual({ error: 'offline' });
  expect(await phone.askTicket()).toEqual({ ...TICKET, codeIsCurrent: !isDone });
  expect(phone.getState()).toMatchObject({ codeMayBeOld: true }); // It could still change.
  vi.setSystemTime(Date.now() + 60_000);
  await phone.askTicket();
  expect(phone.getState()).toMatchObject({ code, codeMayBeOld: isDone });
  expect(await other.askTicket()).toEqual(isDone ? { error: 'revoked' } : CHECKED);
  vi.useRealTimers();
});

it('makes a code on a device that got in with Google, which knows none', async () => {
  const client = createClient();
  const entry = await client.createSpace();
  if ('error' in entry) throw new Error(entry.error);
  const other = createPhone();
  await other.joinSpace(entry.code);
  await run(
    `INSERT INTO google_links (google_sub, space_id, created_at)
      SELECT 'account', space_id, 1 FROM sync_devices WHERE token_hash = ?`,
    await hashSecret(entry.token),
  );
  await run(
    'UPDATE sync_devices SET by_google = 1 WHERE token_hash = ?',
    await hashSecret(entry.token),
  );
  const place = JSON.stringify({ id: 'place', token: entry.token });
  const phone = createPhone(client, new Map([[MEMBERSHIP_KEY, place]]));

  expect(await phone.askTicket()).toEqual({ ...TICKET, google: 'this_device' });
  expect(await other.askTicket()).toEqual({ ...CHECKED, google: 'other_device' });
  const code = codeOf(await phone.replaceCode());
  expect(phone.getState()).toMatchObject({ code, codeMayBeOld: false, google: 'this_device' });
  expect(await phone.askTicket()).toEqual({ ...CHECKED, google: 'this_device' });
  expect(await other.askTicket()).toEqual({ error: 'revoked' });

  // One that didn't get in with the account takes it away.
  await other.disconnect();
  await other.joinSpace(code);
  expect(await other.replaceCode()).toMatchObject({ googleRemoved: true });
  expect(await other.askTicket()).toEqual(CHECKED);
});

it('says why the server refuses', async () => {
  const client = createClient();
  const entry = await client.createSpace();
  if ('error' in entry) throw new Error(entry.error);
  expect(await client.createSpace()).toEqual({ error: 'daily_limit' });

  const robot = createClient({ botCheck: '' });
  expect(await robot.createSpace()).toEqual({ error: 'bot_check' });
  expect(await robot.joinSpace(entry.code)).toEqual({ error: 'bot_check' });

  const other = createClient();
  expect(await other.joinSpace('0'.repeat(28))).toEqual({ error: 'code_not_found' });
  expect(await other.joinSpace(formatSyncCode(entry.code))).toMatchObject({ code: entry.code });
  expect(await other.joinSpace(entry.code)).toEqual({ error: 'daily_limit' });

  expect(await client.getTicket(entry.token, signal)).toEqual(TICKET);
  await run('UPDATE sync_tickets SET issued = ?', DAILY_TICKETS);
  expect(await client.getTicket(entry.token, signal)).toEqual({ error: 'daily_limit' });
  expect(await client.disconnect(entry.token)).toEqual({ done: true });
  expect(await client.disconnect(entry.token)).toEqual({ error: 'revoked' });
  expect(await client.getTicket(entry.token, signal)).toEqual({ error: 'revoked' });
});

it('keeps a phone and the one restored from its backup in the same space', async () => {
  /** What the backup takes to the other phone: CHEF's device ID, but no secrets. */
  const backedUp = new Map<string, string>([[DEVICE_ID_KEY, randomUUID()]]);
  async function openApp() {
    vi.resetModules();
    vi.doMock('@/lib/chef/config', () => ({ API_URL: address() }));
    vi.doMock('@/lib/chef/device-storage', () => ({
      deviceStorage: createStorage(new Map(backedUp)),
      newId: randomUUID,
    }));
    vi.doMock('@/lib/chef/turnstile', () => ({ getTurnstileToken: async () => 'person' }));
    vi.doMock('@/lib/sync/membership-storage', () => ({ membershipStorage: createStorage() }));
    return withTickets((await import('@/lib/sync/app-membership')).appMembership);
  }
  const [one, two] = [await openApp(), await openApp()];
  const code = codeOf(await one.createSpace());
  expect(await two.joinSpace(code)).toEqual({ code });
  expect(await one.askTicket()).toEqual(CHECKED);
  expect(await two.askTicket()).toEqual(CHECKED);
  await createClient().createSpace(); // `useSpaces` wants a secret to look for.
});
