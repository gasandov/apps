import { formatSyncCode, isRecord } from '@apps/shared';

import type { SyncAccess } from '@/sync/access';

import type { Entry, SyncClient, SyncErrorKind } from './client';
import { type AccessDeps, createSyncAccess } from './sync-access';

/** Where the device keeps one text with its code and token. Any call may throw. */
export type MembershipStorage = Readonly<{
  /** Null if there is nothing. */
  read: () => string | null;
  write: (text: string) => void;
  remove: () => Promise<void>;
  /** Calls back when something else, such as another tab, may have changed it. Returns a way to stop. */
  watch?: (onChange: () => void) => () => void;
}>;

export const MEMBERSHIP_KEY = 'recipes.syncMembership';

/** What is kept on the device. */
type Membership = Entry &
  Readonly<{
    /** Random, and new each time the device joins. Not a secret: the first sync's mark has it. */
    id: string;
    /** See `MembershipState`. */
    codeMayBeOld: boolean;
  }>;

export type MembershipState =
  | Readonly<{ status: 'none' }>
  /** Something is kept but can't be read, now or ever. Try `refresh`; `disconnect` throws it away. */
  | Readonly<{ status: 'unreadable' }>
  | Readonly<{
      status: 'member';
      /** To show it, with its dashes. Never log it. */
      code: string;
      /**
       * A new code was asked for and its answer never arrived, so this one may not work any
       * more. Asking again settles it.
       */
      codeMayBeOld: boolean;
      /** The same object until the device leaves the space, also with a new code. */
      access: SyncAccess;
    }>;

export type MembershipErrorKind =
  | SyncErrorKind
  /** This device's storage can't be read or written. Nothing was asked of the server. */
  | 'storage'
  /** Another of these requests hasn't ended. */
  | 'busy'
  /** It is in a space already: disconnect first. */
  | 'already_member'
  | 'not_member';

/** `code` has its dashes. */
export type MembershipAnswer =
  | Readonly<{ code: string }>
  /** Done, but this device couldn't keep it. The code is nowhere else, so show it. */
  | Readonly<{ error: 'not_saved'; code: string }>
  | Readonly<{ error: MembershipErrorKind }>;

export type MembershipStore = Readonly<{
  /** The same object until something changes. */
  getState: () => MembershipState;
  /** Calls back after each change, also one made in another tab. Returns a way to stop. */
  watch: (onChange: () => void) => () => void;
  /** Reads it again, after `unreadable`. */
  refresh: () => void;
  createSpace: () => Promise<MembershipAnswer>;
  joinSpace: (typedCode: string) => Promise<MembershipAnswer>;
  /** Also disconnects the other devices. */
  replaceCode: () => Promise<MembershipAnswer>;
  /**
   * Leaves the space, also without a network, and forgets the code. The recipes stay.
   * `toldServer` is false if the server still has this device, whose token nobody has any more.
   */
  disconnect: () => Promise<
    Readonly<{ toldServer: boolean }> | Readonly<{ error: 'storage' | 'busy' }>
  >;
}>;

export type MembershipDeps = AccessDeps &
  Readonly<{ client: SyncClient; storage: MembershipStorage; newId: () => string }>;

function parseMembership(text: string): Membership | undefined {
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return undefined; // Without the error, which quotes the text.
  }
  if (
    !isRecord(saved) ||
    typeof saved.id !== 'string' ||
    typeof saved.code !== 'string' ||
    typeof saved.token !== 'string'
  ) {
    return undefined;
  }
  const { id, code, token } = saved;
  return { id, code, token, codeMayBeOld: saved.codeMayBeOld === true };
}

/** The device's place in a space: reads it, keeps it, and changes it one request at a time. */
export function createMembershipStore(deps: MembershipDeps): MembershipStore {
  const { client, storage, newId } = deps;
  const watchers = new Set<() => void>();
  let stopWatching: (() => void) | undefined;
  let isBusy = false;
  /** What was last read or written. Undefined before that, and if it can't be read. */
  let knownText: string | null | undefined;
  let membership: Membership | undefined;
  let state: MembershipState | undefined;

  function toState(next: Membership): MembershipState {
    const access =
      state?.status === 'member' && membership?.id === next.id
        ? state.access
        : createSyncAccess(next, deps);
    const { code, codeMayBeOld } = next;
    return { status: 'member', code: formatSyncCode(code), codeMayBeOld, access };
  }

  function take(text: string | null): MembershipState {
    if (state !== undefined && text === knownText) {
      return state;
    }
    const isFirst = state === undefined;
    const next = text === null ? undefined : parseMembership(text);
    const current: MembershipState =
      next === undefined ? { status: text === null ? 'none' : 'unreadable' } : toState(next);
    state = current;
    knownText = text;
    membership = next;
    if (!isFirst) {
      [...watchers].forEach((watcher) => watcher());
    }
    return current;
  }

  /** Reads it again, as another tab may have changed it. */
  function refresh(): MembershipState {
    let text: string | null;
    try {
      text = storage.read();
    } catch {
      // What was read before is still good.
      state ??= { status: 'unreadable' };
      return state;
    }
    return take(text);
  }

  function save(next: Membership): boolean {
    const text = JSON.stringify(next);
    try {
      storage.write(text);
    } catch {
      return false;
    }
    take(text);
    return true;
  }

  async function alone<Answer>(
    action: () => Promise<Answer>,
  ): Promise<Answer | Readonly<{ error: 'busy' }>> {
    if (isBusy) {
      return { error: 'busy' };
    }
    isBusy = true;
    try {
      return await action();
    } finally {
      isBusy = false;
    }
  }

  async function enter(
    ask: () => ReturnType<SyncClient['createSpace']>,
  ): Promise<MembershipAnswer> {
    const { status } = refresh();
    if (status !== 'none') {
      return { error: status === 'member' ? 'already_member' : 'storage' };
    }
    const entry = await ask();
    if ('error' in entry) {
      return entry;
    }
    // Another tab may have joined meanwhile. If with the same code, the server only knows one of
    // the two tokens, probably the last one. If not, this space goes: nothing was sent to it.
    if (refresh().status === 'member' && membership?.code !== entry.code) {
      void client.disconnect(entry.token);
      return { error: 'already_member' };
    }
    const code = formatSyncCode(entry.code);
    return save({ ...entry, id: newId(), codeMayBeOld: false })
      ? { code }
      : { error: 'not_saved', code };
  }

  return {
    getState: () => state ?? refresh(),
    watch(onChange) {
      watchers.add(onChange);
      if (stopWatching === undefined && storage.watch !== undefined) {
        stopWatching = storage.watch(refresh);
        refresh(); // Nobody was listening until now.
      }
      return () => {
        watchers.delete(onChange);
        if (watchers.size === 0) {
          stopWatching?.();
          stopWatching = undefined;
        }
      };
    },
    refresh: () => void refresh(),
    createSpace: () => alone(() => enter(client.createSpace)),
    joinSpace: (typedCode) => alone(() => enter(() => client.joinSpace(typedCode))),
    replaceCode: () =>
      alone(async () => {
        const { status } = refresh();
        const before = membership;
        if (before === undefined) {
          return { error: status === 'unreadable' ? 'storage' : 'not_member' };
        }
        // Noted first: if the answer is lost, or the app closes, the old code may be shown but
        // not as a good one. It also shows that this device can keep the new one.
        if (!save({ ...before, codeMayBeOld: true })) {
          return { error: 'storage' };
        }
        const answer = await client.replaceCode(before.token);
        if ('error' in answer) {
          return answer;
        }
        const code = formatSyncCode(answer.code);
        refresh();
        // Another tab may have left the space meanwhile.
        return membership?.id === before.id &&
          save({ ...before, code: answer.code, codeMayBeOld: false })
          ? { code }
          : { error: 'not_saved', code };
      }),
    disconnect: () =>
      alone(async () => {
        refresh();
        const token = membership?.token;
        // Here first: it works offline, and closing the app halfway leaves the device out, not in.
        try {
          await storage.remove();
        } catch {
          return { error: 'storage' };
        }
        take(null);
        if (token === undefined) {
          return { toldServer: false };
        }
        const answer = await client.disconnect(token);
        return { toldServer: !('error' in answer) || answer.error === 'revoked' };
      }),
  };
}
