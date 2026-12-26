import { randomUUID } from 'node:crypto';
import { formatSyncCode } from '@apps/shared';
import { expect, it } from 'vitest';
import type { SyncClient } from '@/lib/sync/client';
import { createMembershipStore } from '@/lib/sync/membership';
import { DAILY_TICKETS } from '../src/sync/tickets';
import { useSpaces } from './spaces';

const { createClient, run } = useSpaces({ SYNC_CREATE_DEVICE_LIMIT: 1, SYNC_JOIN_DEVICE_LIMIT: 2 });
const { signal } = new AbortController();
const TICKET = { ticket: expect.any(String), serverTime: expect.any(Number) };

/** A phone's membership over the real routes. Only its storage is not real. */
function createPhone(client: SyncClient = createClient()) {
  let kept: string | null = null;
  const marks = new Map<string, string>();
  const membership = createMembershipStore({
    client,
    storage: {
      read: () => kept,
      write: (text) => void (kept = text),
      remove: async () => void (kept = null),
    },
    marks: {
      getItem: (key) => marks.get(key) ?? null,
      setItem: (key, value) => void marks.set(key, value),
    },
    newId: randomUUID,
  });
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
  expect(await one.askTicket()).toEqual(TICKET);
  expect(await two.askTicket()).toEqual(TICKET);

  const newCode = codeOf(await one.replaceCode());
  expect(newCode).not.toBe(code);
  expect(await one.askTicket()).toEqual(TICKET);
  expect(await two.askTicket()).toEqual({ error: 'revoked' });
  expect(await two.replaceCode()).toEqual({ error: 'revoked' });
  // The server no longer has it, which is what was asked.
  expect(await two.disconnect()).toEqual({ toldServer: true });
  expect(await two.joinSpace(code)).toEqual({ error: 'code_not_found' });
  expect(await createPhone().joinSpace(newCode)).toEqual({ code: newCode });

  expect(await one.disconnect()).toEqual({ toldServer: true });
  expect(one.getState()).toEqual({ status: 'none' });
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
