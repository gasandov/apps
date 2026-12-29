import { formatSyncCode, type GoogleAccess, isRecord } from '@apps/shared';

import type { SyncAccess, TicketAnswer } from '@/sync/access';

import type { KeyValueStorage } from '../chef/device-id';
import { withTimeLimit } from '../time-limit';

import {
  type Entry,
  type GoogleProof,
  type NewCode,
  SYNC_LIMIT_MS,
  type SyncClient,
  type SyncErrorKind,
} from './client';
import { createFirstSyncMark, createSyncAccess } from './sync-access';

/** Where the device keeps its secrets for sync, and its ID there. Any call may throw. */
export type MembershipStorage = KeyValueStorage &
  Readonly<{
    removeItem: (key: string) => Promise<void>;
    /** Calls back when the text of `key` may have changed, or be readable now. Returns a way to stop. */
    watch: (key: string, onChange: () => void) => () => void;
  }>;

export const MEMBERSHIP_KEY = 'recipes.syncMembership';
/**
 * The random ID that sync knows this device by. Not CHEF's, which a backup takes to another phone:
 * the server keeps one place in a space for each ID, so the two phones would throw each other out.
 */
export const SYNC_DEVICE_ID_KEY = 'recipes.syncDeviceId';
/** Where to try whether a membership would fit. Empty otherwise. */
const TRIAL_KEY = 'recipes.syncTrial';
/**
 * The ID of the last membership that ended because its space was deleted from this device, so that
 * another tab, which may have been hidden and offline, knows that it didn't just leave.
 */
export const DELETED_SPACE_KEY = 'recipes.syncDeletedSpace';
/** What the server gives to a device that gets in. With Google it doesn't say the code. */
type Way = Pick<Entry, 'token'> & Partial<Pick<Entry, 'code'>>;

/** More than a membership takes. */
const TRIAL_TEXT = ' '.repeat(300);

/** A request for a new code that hasn't ended, or whose answer never came. */
type Asking = Readonly<{
  id: string;
  at: number;
  /** Another one was running too, so its answer may not have the last code. */
  isMixed: boolean;
}>;

/** After this a request has surely ended, also at the server, although no answer came. */
const ASKING_LIMIT_MS = 2 * SYNC_LIMIT_MS;
/** How long until the code is checked again if that failed. Then twice as long each time. */
const CHECK_AGAIN_MS = 60_000;

/**
 * What is kept on the device. An app from before `code` could be missing says that it can't read one
 * without it: it neither connects nor writes over it, and only forgets it if the person asks.
 */
type Membership = Readonly<{
  code?: string;
  token: string;
  /** Random, and new each time the device joins. Not a secret: the first sync's mark has it. */
  id: string;
  /** See `MembershipState`. */
  codeMayBeOld: boolean;
  /** The requests for a new code of all the tabs. */
  asking: readonly Asking[];
}>;

export type MembershipState =
  | Readonly<{
      status: 'none';
      /** This device was in a space until now, and it was deleted from here, maybe in another tab. */
      wasDeleted?: boolean;
    }>
  /** Something is kept but can't be read, now or ever. Try `refresh`; `disconnect` throws it away. */
  | Readonly<{ status: 'unreadable' }>
  | Readonly<{
      status: 'member';
      /** Another one each time that the device joins. Not a secret. */
      id: string;
      /**
       * To show it, with its dashes. Never log it. A device that got in with Google doesn't know its
       * space's code, unless it asks for a new one.
       */
      code?: string;
      /**
       * This one no longer works, or may not: a new code was asked for and its answer never
       * arrived. `settleDoubt` and each connection find out; if it is old, ask for another.
       */
      codeMayBeOld: boolean;
      /** The server said so. Known only while the app is open: each connection finds out again. */
      codeIsOld: boolean;
      /**
       * When the last request for a new code that has no answer was noted (ms), however long ago.
       * See `msUntilSettled`.
       */
      askedAt?: number;
      /**
       * What the last ticket said. Known only while the app is open, and not before the first one, nor
       * from an older server.
       */
      google?: GoogleAccess;
      /** The same object until the device leaves the space, also with a new code. */
      access: SyncAccess;
    }>;

export type MembershipErrorKind =
  | SyncErrorKind
  /** Nothing was asked, as there is surely no network. The screens say it, not the store. */
  | 'not_asked'
  /** Another of these requests hasn't ended. */
  | 'busy'
  /** It is in a space already: disconnect first. */
  | 'already_member'
  | 'not_member'
  /**
   * Another request, of another tab or whose answer was lost, may replace the code after this
   * one. `codeMayBeOld` is true until `settleDoubt` finds out, in about a minute.
   */
  | 'code_in_doubt';

/** `code` has its dashes. `googleRemoved` may also come with `code_in_doubt`. */
export type MembershipAnswer =
  | NewCode
  /**
   * Done, but this device couldn't keep it. The code is nowhere else, so show it. `mayBeOld`: another
   * request may replace it, or did.
   */
  | (Readonly<{ error: 'not_saved'; mayBeOld?: boolean }> & NewCode)
  /** Nobody waited for the answer any more, so the device isn't in the space. */
  | Readonly<{ error: 'cancelled' | MembershipErrorKind; googleRemoved?: boolean }>;

/** The same for a way in that brings no code. If the device can't keep its place it is `storage`. */
export type EntryAnswer =
  Readonly<{ entered: true }> | Readonly<{ error: MembershipErrorKind | 'cancelled' }>;

/** Why the data in the cloud wasn't deleted, or may not be. */
export type CloudDeletionErrorKind =
  | MembershipErrorKind
  /** Nothing was asked: this device doesn't have yet all that the cloud has, which may be the only copy. */
  | 'first_sync';

export type MembershipStore = Readonly<{
  /** The same object until something changes. */
  getState: () => MembershipState;
  /** Calls back after each change, also one made in another tab. Returns a way to stop. */
  watch: (onChange: () => void) => () => void;
  /** Reads it again, after `unreadable`. */
  refresh: () => void;
  createSpace: () => Promise<MembershipAnswer>;
  /**
   * If the signal is aborted before the answer comes, the device leaves instead of staying. What
   * was asked goes on until then, or the server could keep a token that nobody knows.
   */
  joinSpace: (typedCode: string, signal?: AbortSignal) => Promise<MembershipAnswer>;
  /** The same with a Google account that has a space. */
  enterWithGoogle: (proof: GoogleProof, signal: AbortSignal) => Promise<EntryAnswer>;
  /** Creates the space of a Google account that has none. */
  createWithGoogle: (proof: GoogleProof) => Promise<MembershipAnswer>;
  /** Also disconnects the other devices. */
  replaceCode: () => Promise<MembershipAnswer>;
  /**
   * If the code is in doubt, asks the server whether it is the current one, once no request for
   * another can change it any more. Call it while connected, and again after each change of the
   * state. Returns a way to stop.
   */
  settleDoubt: () => () => void;
  /**
   * Leaves the space, also without a network, and forgets the code. The recipes stay.
   * `toldServer` is false if the server still has this device, whose token nobody has any more.
   */
  disconnect: () => Promise<
    Readonly<{ toldServer: boolean }> | Readonly<{ error: 'storage' | 'busy' }>
  >;
  /**
   * Deletes all that the cloud has of the space, for all its devices, and then leaves it. The recipes
   * stay here. After `offline` or `unavailable` it may have been done, and asking again finds out:
   * `revoked` means that this device has no place there any more, for that or another reason. Refused
   * until this device's first sync with the space is done, and with `not_member` if `id` isn't the
   * membership that the device has now: the person was asked about another space.
   */
  deleteCloudData: (
    id: string,
  ) => Promise<Readonly<{ deleted: true }> | Readonly<{ error: CloudDeletionErrorKind }>>;
}>;

export type MembershipDeps = Readonly<{
  client: SyncClient;
  storage: MembershipStorage;
  /** Where the first sync's mark is kept, with the recipes (see `createFirstSyncMark`), and `DELETED_SPACE_KEY`. */
  marks: KeyValueStorage;
  newId: () => string;
}>;

/** After these, the server may have replaced the code, or another device did. */
const CODE_IN_DOUBT: ReadonlySet<SyncErrorKind> = new Set(['offline', 'unavailable', 'revoked']);

const isRunning = ({ at }: Pick<Asking, 'at'>) => Math.abs(Date.now() - at) < ASKING_LIMIT_MS;

/** How long a request noted at `askedAt` may still change the code, so nobody can know it yet. */
export function msUntilSettled(askedAt?: number): number {
  return askedAt !== undefined && isRunning({ at: askedAt })
    ? askedAt + ASKING_LIMIT_MS - Date.now()
    : 0;
}

const lastOf = (asking: readonly Asking[]) =>
  asking.length === 0 ? undefined : Math.max(...asking.map(({ at }) => at));

/** None in what an earlier version of the app kept. */
function parseAsking(saved: unknown): readonly Asking[] {
  return Array.isArray(saved)
    ? saved.flatMap((one: unknown) =>
        isRecord(one) && typeof one.id === 'string' && typeof one.at === 'number'
          ? [{ id: one.id, at: one.at, isMixed: one.isMixed === true }]
          : [],
      )
    : [];
}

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
    (saved.code !== undefined && typeof saved.code !== 'string') ||
    typeof saved.token !== 'string'
  ) {
    return undefined;
  }
  const { id, code, token } = saved;
  return {
    id,
    code,
    token,
    // One that is asked for without having another leaves nothing to doubt.
    codeMayBeOld: code !== undefined && saved.codeMayBeOld === true,
    asking: parseAsking(saved.asking),
  };
}

/**
 * The device's place in a space: reads it, keeps it, and changes it one request at a time. Create
 * it before the recipes load, because of the first sync's mark.
 */
export function createMembershipStore({
  client,
  storage,
  marks,
  newId,
}: MembershipDeps): MembershipStore {
  const firstSync = createFirstSyncMark(marks);
  const watchers = new Set<() => void>();
  let stopWatching: (() => void) | undefined;
  let isBusy = false;
  /** What was last read or written. Undefined before that, and if it can't be read. */
  let knownText: string | null | undefined;
  let membership: Membership | undefined;
  let state: MembershipState | undefined;
  /** The server said that this one no longer works. It never will again. */
  let oldCode: string | undefined;
  /** An older server, which can't say it, was asked about this one. */
  let unknownCode: string | undefined;
  /** What the last ticket of a membership said of Google. */
  let lastSaid: Readonly<{ id: string; google?: GoogleAccess }> | undefined;

  function toState(next: Membership): MembershipState {
    const access =
      state?.status === 'member' && membership?.id === next.id
        ? state.access
        : createSyncAccess(next.id, (signal) => getTicket(next, signal), firstSync);
    const codeIsOld = next.code !== undefined && next.code === oldCode;
    return {
      status: 'member',
      id: next.id,
      ...(next.code !== undefined && { code: formatSyncCode(next.code) }),
      codeMayBeOld: next.codeMayBeOld || codeIsOld, // Also if that couldn't be written.
      codeIsOld,
      askedAt: lastOf(next.asking),
      google: lastSaid?.id === next.id ? lastSaid.google : undefined,
      access,
    };
  }

  function tellWatchers() {
    for (const watcher of [...watchers]) {
      try {
        watcher();
      } catch (error) {
        console.error('The sync membership could not be shown', error);
      }
    }
  }

  function wasDeleted(id: string): boolean {
    try {
      return marks.getItem(DELETED_SPACE_KEY) === id;
    } catch {
      return false;
    }
  }

  function toOutside(): MembershipState {
    return membership !== undefined && wasDeleted(membership.id)
      ? { status: 'none', wasDeleted: true }
      : { status: 'none' };
  }

  function take(text: string | null): MembershipState {
    if (state !== undefined && text === knownText) {
      return state;
    }
    const isFirst = state === undefined;
    const next = text === null ? undefined : parseMembership(text);
    const outside = () => (text === null ? toOutside() : ({ status: 'unreadable' } as const));
    const current = next === undefined ? outside() : toState(next);
    state = current;
    knownText = text;
    membership = next;
    if (!isFirst) {
      tellWatchers();
    }
    return current;
  }

  /** Reads it again, as another tab may have changed it. */
  function refresh(): MembershipState {
    let text: string | null;
    try {
      text = storage.getItem(MEMBERSHIP_KEY);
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
      storage.setItem(MEMBERSHIP_KEY, text);
    } catch {
      return false;
    }
    take(text);
    return true;
  }

  /** Notes what the server said of Google for a membership. */
  function learnGoogle(id: string, google?: GoogleAccess) {
    if (membership?.id !== id) {
      return; // Late: it is about a place that this device has left.
    }
    lastSaid = { id, google };
    if (state?.status === 'member' && state.google !== google) {
      state = toState(membership);
      tellWatchers();
    }
  }

  /** Notes what the server said of the code in `asked`, unless another one is kept by now. */
  function learnCode(asked: Membership, wasSettled: boolean, codeIsCurrent?: boolean) {
    if (asked.code === undefined) {
      return;
    }
    if (codeIsCurrent === undefined) {
      unknownCode = asked.code;
      return;
    }
    if (!codeIsCurrent) {
      oldCode = asked.code;
    }
    try {
      take(storage.getItem(MEMBERSHIP_KEY));
    } catch {
      return; // Another tab may have kept a newer code, which must not be written over.
    }
    const now = membership;
    if (now === undefined || now.id !== asked.id || now.code !== asked.code) {
      return;
    }
    // A code that was replaced never works again. One that works may still be replaced by a request
    // that was running then, or that was noted since.
    const hasNewRequest = now.asking.some(({ id }) => asked.asking.every((one) => one.id !== id));
    if (!codeIsCurrent) {
      if (!now.codeMayBeOld) {
        save({ ...now, codeMayBeOld: true });
      }
      if (state?.status === 'member' && !state.codeIsOld) {
        state = toState(now);
        tellWatchers();
      }
    } else if (now.codeMayBeOld && wasSettled && !hasNewRequest) {
      save({ ...now, codeMayBeOld: false, asking: [] });
    }
  }

  /** Gets a ticket and, with it, learns whether the code is still good. That never stops it. */
  async function getTicket(
    { id, token }: Pick<Membership, 'id' | 'token'>,
    signal: AbortSignal,
  ): Promise<TicketAnswer> {
    refresh();
    const asked = membership?.id === id ? membership : undefined;
    const wasSettled = asked?.asking.some(isRunning) === false;
    const answer = await client.getTicket(token, signal, asked?.code);
    if (asked !== undefined && !('error' in answer)) {
      learnCode(asked, wasSettled, answer.codeIsCurrent);
      learnGoogle(id, answer.google);
    }
    return answer;
  }

  /** Asking for a space that can't be kept would leave one on the server, out of a few a day. */
  function canSave(): boolean {
    try {
      storage.setItem(TRIAL_KEY, TRIAL_TEXT);
      storage.setItem(TRIAL_KEY, '');
      return true;
    } catch {
      return false;
    }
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

  /**
   * Whether the token of `kept` no longer works. For one that another tab has just got it means that both
   * got into the same space: there the server only knows the last token, which only it can tell. Undefined
   * if there is no answer.
   */
  async function isReplaced(kept: Membership): Promise<boolean | undefined> {
    try {
      const answer = await withTimeLimit(SYNC_LIMIT_MS, (signal) =>
        client.getTicket(kept.token, signal),
      );
      return 'error' in answer && answer.error === 'revoked';
    } catch {
      return undefined;
    }
  }

  /** Keeps a way into a space as this device's place, unless the one that another tab got is good. */
  async function settle(entry: Way, isWanted: boolean): Promise<'kept' | 'notKept' | 'notSaved'> {
    refresh();
    const kept = membership;
    if (kept === undefined && !isWanted) {
      void client.disconnect(entry.token); // If it fails, the server keeps a place nobody uses.
      return 'notKept';
    }
    const isLast = kept === undefined || (await isReplaced(kept));
    refresh();
    if (membership?.id !== kept?.id) {
      return settle(entry, isWanted); // Another tab changed it meanwhile.
    }
    if (isLast !== true) {
      if (isLast === false) {
        void client.disconnect(entry.token); // Nothing was sent to that space.
      }
      return 'notKept';
    }
    const { token, code } = entry;
    const place = { token, id: newId(), codeMayBeOld: false, asking: [] };
    // With Google the server doesn't say the code. The one of the other tab is probably still good.
    const known = code ?? membership?.code;
    const isDoubted = code === undefined && known !== undefined;
    const isSaved = save({
      ...place,
      code: known,
      ...(isDoubted && { codeMayBeOld: true, asking: membership?.asking ?? [] }),
    });
    return isSaved ? 'kept' : 'notSaved';
  }

  /** Asks for a way into a space, and keeps it as this device's place. */
  async function enter<Entered extends Way>(
    ask: () => Promise<Entered | Readonly<{ error: SyncErrorKind }>>,
    signal?: AbortSignal,
  ): Promise<
    | Readonly<{ entry: Entered; isSaved: boolean }>
    | Readonly<{ error: MembershipErrorKind | 'cancelled' }>
  > {
    const { status } = refresh();
    if (status !== 'none') {
      return { error: status === 'member' ? 'already_member' : 'storage' };
    }
    if (!canSave()) {
      return { error: 'storage' };
    }
    const entry = await ask();
    const isWanted = signal?.aborted !== true;
    if ('error' in entry) {
      return isWanted ? entry : { error: 'cancelled' };
    }
    const end = await settle(entry, isWanted);
    if (!isWanted) {
      return { error: 'cancelled' };
    }
    return end === 'notKept' ? { error: 'already_member' } : { entry, isSaved: end === 'kept' };
  }

  async function enterWithCode(...how: Parameters<typeof enter<Entry>>): Promise<MembershipAnswer> {
    const answer = await enter(...how);
    if ('error' in answer) {
      return answer;
    }
    const code = formatSyncCode(answer.entry.code);
    return answer.isSaved ? { code } : { error: 'not_saved', code };
  }

  return {
    getState: () => state ?? refresh(),
    watch(onChange) {
      watchers.add(onChange);
      if (stopWatching === undefined) {
        stopWatching = storage.watch(MEMBERSHIP_KEY, refresh);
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
    createSpace: () => alone(() => enterWithCode(client.createSpace)),
    joinSpace: (typedCode, signal) =>
      alone(() => enterWithCode(() => client.joinSpace(typedCode), signal)),
    createWithGoogle: (proof) => alone(() => enterWithCode(() => client.createWithGoogle(proof))),
    enterWithGoogle: (proof, signal) =>
      alone(async () => {
        const answer = await enter(() => client.enterWithGoogle(proof), signal);
        if ('error' in answer) {
          return answer;
        }
        if (!answer.isSaved) {
          void client.disconnect(answer.entry.token); // Signing in again gives another.
          return { error: 'storage' };
        }
        return { entered: true };
      }),
    replaceCode: () =>
      alone(async () => {
        const { status } = refresh();
        const before = membership;
        if (before === undefined) {
          return { error: status === 'unreadable' ? 'storage' : 'not_member' };
        }
        // Noted first: if the answer is lost, or the app closes, the old code may be shown but
        // not as a good one. It also shows that this device can keep the new one.
        const others = before.asking.filter(isRunning).map((one) => ({ ...one, isMixed: true }));
        const own = { id: newId(), at: Date.now(), isMixed: others.length > 0 };
        if (!save({ ...before, codeMayBeOld: true, asking: [...others, own] })) {
          return { error: 'storage' };
        }
        const answer = await client.replaceCode(before.token);
        refresh();
        // Another tab may have left the space meanwhile, or replaced the code.
        const now = membership?.id === before.id ? membership : undefined;
        // With two requests at once, only the server knows which one was the last. One of them may
        // have no tab any more, so whoever is left can't take its own code for a good one.
        const isSure = now?.asking.some(({ id, isMixed }) => id === own.id && !isMixed) === true;
        const asking = now?.asking.filter(({ id }) => id !== own.id) ?? [];
        if ('error' in answer) {
          if (now !== undefined && CODE_IN_DOUBT.has(answer.error)) {
            // It stays noted: the server may still do it, even after a later request. Counted from
            // now, as a device that slept may have sent it long after it was first noted. With
            // another ID, so that a ticket on its way, which took it for ended, sees it as new.
            const lost = { ...own, id: newId(), at: Date.now() };
            save({ ...now, asking: [...asking, lost], codeMayBeOld: true });
          } else if (now !== undefined) {
            save({ ...now, asking, codeMayBeOld: !isSure || before.codeMayBeOld });
          }
          return answer;
        }
        const code = formatSyncCode(answer.code);
        const { googleRemoved } = answer;
        if (googleRemoved) {
          learnGoogle(before.id, 'none');
        }
        if (now === undefined) {
          return { error: 'not_saved', code, googleRemoved };
        }
        const isSaved = save({ ...now, asking, code: answer.code, codeMayBeOld: !isSure });
        if (!isSaved) {
          return { error: 'not_saved', code, googleRemoved, ...(!isSure && { mayBeOld: true }) };
        }
        return isSure ? { code, googleRemoved } : { error: 'code_in_doubt', googleRemoved };
      }),
    settleDoubt() {
      let isStopped = false;
      /** One at a time: until the next check, and then the limit of that one. */
      let timer: ReturnType<typeof setTimeout> | undefined;
      let waiting: AbortController | undefined;
      function plan(ms: number, againMs: number) {
        timer = setTimeout(() => void check(againMs), ms);
      }
      async function check(againMs: number) {
        const asked = membership;
        if (!asked?.codeMayBeOld || [oldCode, unknownCode].includes(asked.code)) {
          return;
        }
        const running = asked.asking.filter(isRunning);
        if (running.length > 0) {
          plan(msUntilSettled(lastOf(running)), againMs);
          return;
        }
        // Nobody uses the ticket. If it is refused, the next connection says what is wrong.
        const controller = new AbortController();
        waiting = controller;
        timer = setTimeout(() => controller.abort(), SYNC_LIMIT_MS);
        const answer = await getTicket(asked, controller.signal).catch(() => undefined);
        clearTimeout(timer);
        if (!isStopped && (answer === undefined || !('error' in answer))) {
          plan(againMs, 2 * againMs); // Then it does nothing if this settled it.
        }
      }
      plan(0, CHECK_AGAIN_MS);
      return () => {
        isStopped = true;
        clearTimeout(timer);
        waiting?.abort();
      };
    },
    disconnect: () =>
      alone(async () => {
        refresh();
        const token = membership?.token;
        // Here first: it works offline, and closing the app halfway leaves the device out, not in.
        try {
          await storage.removeItem(MEMBERSHIP_KEY);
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
    deleteCloudData: (id) =>
      alone(async () => {
        const { status } = refresh();
        const before = membership;
        if (before === undefined) {
          return { error: status === 'unreadable' ? 'storage' : 'not_member' };
        }
        if (before.id !== id) {
          return { error: 'not_member' };
        }
        if (!firstSync.isDone(before.id)) {
          return { error: 'first_sync' };
        }
        // Forgotten only once it is surely done: until then the token is the only way to ask again.
        const answer = await client.deleteSpace(before.token);
        if ('error' in answer) {
          return answer;
        }
        refresh();
        // Another tab may have left meanwhile, and be in another space.
        if (membership?.id === before.id) {
          try {
            marks.setItem(DELETED_SPACE_KEY, before.id); // First: the other tabs follow the next line.
          } catch {
            // They only say that this device isn't in a space.
          }
          try {
            await storage.removeItem(MEMBERSHIP_KEY);
            take(null);
          } catch {
            // It stays with a token that is good for nothing: the card says so, and offers to leave.
          }
        }
        return { deleted: true };
      }),
  };
}
