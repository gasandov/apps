import { type GoogleAccess, isRecord, parseSyncCode, readGoogleAccess } from '@apps/shared';

import type { TicketAnswer } from '@/sync/access';
import { MAX_CLOCK_ERROR_MS } from '@/sync/server-clock';

import { callApi, type GuestDeps, guestHeaders } from '../api-call';

/** Why a sync request failed, so that the screen picks the Spanish message. */
export type SyncErrorKind =
  /** It can't be a code: a letter is missing or wrong. Nothing was sent. */
  | 'invalid_code'
  /** No space has this code. It may have been replaced. */
  | 'code_not_found'
  /** This device, or its network, has created or joined too many spaces today (UTC). */
  | 'daily_limit'
  | 'bot_check'
  /** The sign-in with Google took too long, or was used already. Sign in again. */
  | 'invalid_grant'
  /** The Google account has no space. Nothing was done, and the same sign-in is still good. */
  | 'account_without_space'
  /** The Google account has a space already. The same. */
  | 'account_has_space'
  /** The device's space has another Google account. The same. */
  | 'space_has_account'
  /** The device is in the space of the Google account already. The same. */
  | 'already_here'
  /** This device is no longer in the space: it was removed, or the code was replaced. */
  | 'revoked'
  /** No answer came back. What was asked may still have been done. */
  | 'offline'
  /** This device's storage can't be read or written. Nothing was asked of the server. */
  | 'storage'
  /** The server failed, or took too long. What was asked may still have been done. */
  | 'unavailable';

type Failure<Kind extends SyncErrorKind = SyncErrorKind> = Readonly<{ error: Kind }>;

/** The device's place in a space. Both are secrets: never log them nor put them in an error. */
export type Entry = Readonly<{ code: string; token: string }>;

/** What shows that a person signed in with Google from this browser. Both are secrets, for 10 minutes. */
export type GoogleProof = Readonly<{
  /** What came back from Google. */
  grant: string;
  /** What this browser kept meanwhile. */
  verifier: string;
}>;

/** What only the device's place in the space needs. Not there if the server can't tell. */
export type PlaceTicketAnswer = TicketAnswer &
  Readonly<{
    /** Whether the code that was sent still works. */
    codeIsCurrent?: boolean;
    google?: GoogleAccess;
    /** When another device last left this space for the one of a Google account (server's clock, ms). */
    spaceMovedAt?: number;
  }>;

/** `googleRemoved`: the space's Google account doesn't open it any more. */
export type NewCode = Readonly<{ code: string; googleRemoved?: boolean }>;

/** Its answers never reject, except `getTicket`. Codes come without dashes (`formatSyncCode`). */
export type SyncClient = Readonly<{
  createSpace: () => Promise<Entry | Failure>;
  /** Joins with a code as a person types it. */
  joinSpace: (typedCode: string) => Promise<Entry | Failure>;
  /** Whether the server lets people in with Google. False too if it doesn't answer. */
  hasGoogle: (signal: AbortSignal) => Promise<boolean>;
  /**
   * Joins the space of the Google account, whose code this device won't know. `leaving`: its token in
   * another space, which stays good. That space's other devices are told that one moved.
   */
  enterWithGoogle: (
    proof: GoogleProof,
    leaving?: string,
  ) => Promise<Pick<Entry, 'token'> | Failure>;
  /** Creates the space of an account that has none. */
  createWithGoogle: (proof: GoogleProof) => Promise<Entry | Failure>;
  /** Lets the Google account into the space of `token`. */
  linkGoogle: (token: string, proof: GoogleProof) => Promise<Readonly<{ done: true }> | Failure>;
  /** Takes its Google account away from the space, if it has one. The devices stay. */
  unlinkGoogle: (token: string) => Promise<Readonly<{ done: true }> | Failure>;
  /** Cancels the space's code, if it has one, and removes its other devices. */
  replaceCode: (token: string) => Promise<NewCode | Failure>;
  /**
   * Removes this device from the space. `revoked` if it was no longer there. With `hasMoved`, the server
   * tells the others that it is now in the space of a Google account.
   */
  disconnect: (token: string, hasMoved?: boolean) => Promise<Readonly<{ done: true }> | Failure>;
  /**
   * Deletes all that the cloud has of the space, for all its devices. Asking again does no harm, but
   * once it is done the answer is `revoked`, as for a device that was removed.
   */
  deleteSpace: (token: string) => Promise<Readonly<{ done: true }> | Failure>;
  /**
   * See `SyncAccess`. `code` is the one that this device keeps, to learn whether it is still its
   * space's.
   */
  getTicket: (token: string, signal: AbortSignal, code?: string) => Promise<PlaceTicketAnswer>;
}>;

/** The server's own steps are short, and it waits 2 s at most for connections to close. */
export const SYNC_LIMIT_MS = 30_000;

/** The answers that mean something. The status counts too: another server could be in between. */
const ERROR_KINDS: ReadonlyMap<string, SyncErrorKind> = new Map([
  ['400 invalid_code', 'invalid_code'],
  ['400 invalid_grant', 'invalid_grant'],
  ['401 invalid_token', 'revoked'],
  ['403 bot_check_failed', 'bot_check'],
  ['404 code_not_found', 'code_not_found'],
  ['404 account_without_space', 'account_without_space'],
  ['409 account_has_space', 'account_has_space'],
  ['409 space_has_account', 'space_has_account'],
  ['409 already_here', 'already_here'],
  ['429 daily_limit', 'daily_limit'],
]);

const JSON_BODY = { 'Content-Type': 'application/json' };

type Reply = Readonly<{ fields: Readonly<Record<string, unknown>> }>;

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function readCode(value: unknown): string | undefined {
  return typeof value === 'string' ? parseSyncCode(value) : undefined;
}

export function createSyncClient({
  baseUrl,
  fetcher = fetch,
  getDeviceId,
  getTurnstileToken,
}: GuestDeps & Readonly<{ baseUrl: string; fetcher?: typeof fetch }>): SyncClient {
  async function send(
    path: string,
    init: RequestInit,
    until: number | AbortSignal = SYNC_LIMIT_MS,
  ): Promise<Reply | Failure> {
    const answer = await callApi(
      fetcher,
      `${baseUrl}/sync/${path}`,
      { method: 'POST', ...init },
      until,
    );
    if (typeof answer === 'string') {
      return { error: answer };
    }
    const fields = isRecord(answer.body) ? answer.body : {};
    return answer.ok
      ? { fields }
      : { error: ERROR_KINDS.get(`${answer.status} ${String(fields.error)}`) ?? 'unavailable' };
  }

  /** For the routes open to anyone, with their bot check. */
  async function sendAsGuest(
    path: string,
    body?: unknown,
    headers?: Readonly<Record<string, string>>,
  ): Promise<Reply | Failure> {
    let deviceId: string;
    try {
      deviceId = getDeviceId();
    } catch {
      return { error: 'storage' };
    }
    const guest = await guestHeaders({ getDeviceId: () => deviceId, getTurnstileToken });
    return guest === undefined
      ? { error: 'bot_check' }
      : send(path, {
          headers: { ...guest, ...JSON_BODY, ...headers },
          body: JSON.stringify(body),
        });
  }

  const asDevice = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

  async function create(path: string, body?: unknown): Promise<Entry | Failure> {
    const reply = await sendAsGuest(path, body);
    if ('error' in reply) {
      return reply;
    }
    const code = readCode(reply.fields.code);
    const token = readText(reply.fields.token);
    return code !== undefined && token !== undefined ? { code, token } : { error: 'unavailable' };
  }

  return {
    createSpace: () => create('spaces'),
    async hasGoogle(signal) {
      const reply = await send('ways', { method: 'GET' }, signal);
      return 'fields' in reply && reply.fields.google === true;
    },
    async enterWithGoogle(proof, leaving) {
      const own = leaving === undefined ? undefined : asDevice(leaving).headers;
      const reply = await sendAsGuest('google/enter', proof, own);
      if ('error' in reply) {
        return reply;
      }
      const token = readText(reply.fields.token);
      return token === undefined ? { error: 'unavailable' } : { token };
    },
    createWithGoogle: (proof) => create('google/create', proof),
    async linkGoogle(token, proof) {
      const { headers } = asDevice(token);
      const init = { headers: { ...headers, ...JSON_BODY }, body: JSON.stringify(proof) };
      const reply = await send('google/link', init);
      return 'error' in reply ? reply : { done: true };
    },
    async unlinkGoogle(token) {
      const reply = await send('google/link', { ...asDevice(token), method: 'DELETE' });
      return 'error' in reply ? reply : { done: true };
    },
    async joinSpace(typedCode) {
      const code = parseSyncCode(typedCode);
      if (code === undefined) {
        return { error: 'invalid_code' };
      }
      const reply = await sendAsGuest('devices', { code });
      if ('error' in reply) {
        return reply;
      }
      const token = readText(reply.fields.token);
      return token === undefined ? { error: 'unavailable' } : { code, token };
    },
    async replaceCode(token) {
      const reply = await send('code', asDevice(token));
      if ('error' in reply) {
        return reply;
      }
      const code = readCode(reply.fields.code);
      return code === undefined
        ? { error: 'unavailable' }
        : { code, ...(reply.fields.googleRemoved === true && { googleRemoved: true }) };
    },
    async disconnect(token, hasMoved = false) {
      const reply = await send(hasMoved ? 'device?moved=1' : 'device', {
        ...asDevice(token),
        method: 'DELETE',
      });
      return 'error' in reply ? reply : { done: true };
    },
    async deleteSpace(token) {
      const reply = await send('space', { ...asDevice(token), method: 'DELETE' });
      return 'error' in reply ? reply : { done: true };
    },
    async getTicket(token, signal, code) {
      const { headers } = asDevice(token);
      const init =
        code === undefined
          ? { headers }
          : { headers: { ...headers, ...JSON_BODY }, body: JSON.stringify({ code }) };
      const reply = await send('ticket', init, signal);
      if ('error' in reply) {
        const { error } = reply;
        if (error === 'revoked' || error === 'daily_limit') {
          return { error };
        }
        throw new Error(`No ticket: ${error}`);
      }
      const ticket = readText(reply.fields.ticket);
      const { serverTime, codeIsCurrent, spaceCreatedAt, spaceMovedAt } = reply.fields;
      const google = readGoogleAccess(reply.fields.google);
      if (ticket === undefined || typeof serverTime !== 'number') {
        throw new Error('No ticket: the answer has another shape');
      }
      const isPossible = (time: unknown): time is number =>
        typeof time === 'number' && time > 0 && time <= serverTime + MAX_CLOCK_ERROR_MS;
      return {
        ticket,
        serverTime,
        ...(google !== undefined && { google }),
        ...(isPossible(spaceMovedAt) && { spaceMovedAt }),
        ...(typeof codeIsCurrent === 'boolean' && { codeIsCurrent }),
        // With a date that can't be, everything is uploaded, as with an older server.
        ...(isPossible(spaceCreatedAt) && { spaceCreatedAt }),
      };
    },
  };
}
