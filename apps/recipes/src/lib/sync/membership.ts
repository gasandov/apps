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

/** More than a membership takes, also while the device moves and keeps two places. */
const TRIAL_TEXT = ' '.repeat(1_000);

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

/** The device's place in one space. */
type Place = Readonly<{
  code?: string;
  token: string;
  /** Random, and new each time the device joins. Not a secret: the first sync's mark has it. */
  id: string;
  /** See `MembershipState`. */
  codeMayBeOld: boolean;
  /** The requests for a new code of all the tabs. */
  asking: readonly Asking[];
}>;

/**
 * What is kept on the device, always written whole. An app from before `code` could be missing says that
 * it can't read one without it: it neither connects nor writes over it, and only forgets it if the person
 * asks. One from before `previous` follows the new place, and only drops `previous` if it writes.
 */
type Membership = Place &
  Readonly<{
    /** While the device moves: where it was until the first sync with the new space ends. */
    previous?: Place;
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
      /**
       * When another device last left this space for the one of a Google account (ms), by the server's
       * clock. Known as `google` is. Not there once the space has an account of its own.
       */
      spaceMovedAt?: number;
      /**
       * This device comes from another space, and keeps its place there until its first sync with this
       * one ends. Until then it can go back.
       */
      isMoving?: true;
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

/** `linked`: the account opens the space that this device is in, so there is nowhere to move. */
export type LinkAnswer =
  Readonly<{ linked: true }> | Readonly<{ error: MembershipErrorKind | 'cancelled' }>;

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
  /**
   * What opens the space of the place `id` to a request, if this device still has that place. A
   * secret: only for a header, never in an address, an error or a log.
   */
  tokenOf: (id: string) => string | undefined;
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
  /** Lets a Google account into the space, unless the device's place isn't `id` any more. */
  linkGoogle: (proof: GoogleProof, id: string) => Promise<LinkAnswer>;
  /** Takes the Google account away from it. The devices stay in. Without `error`, it is done. */
  unlinkGoogle: (id: string) => Promise<Readonly<{ error?: MembershipErrorKind }>>;
  /**
   * Moves the device to the space of a Google account. The place `id`, where it was, is kept until
   * `finishMove`. The steps, and what is stored after each one, are in the spec (S7.2).
   */
  moveWithGoogle: (
    proof: GoogleProof,
    id: string,
    signal: AbortSignal,
  ) => Promise<EntryAnswer | LinkAnswer>;
  /** Drops the place before `id`, if the first sync with this one is done. Call it once up to date. */
  finishMove: (id: string) => void;
  /**
   * Leaves `id` for the place before it, also without a network. Without `error`, it is back. If the
   * server says that the one before no longer works, `old_place_gone`: it stays in `id`, for good.
   */
  goBack: (
    id: string,
  ) => Promise<Readonly<{ error?: 'storage' | 'busy' | 'not_member' | 'old_place_gone' }>>;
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

/** What a ticket says of Google, for the place `id`. */
type SaidOfGoogle = Readonly<{ id: string; google?: GoogleAccess; spaceMovedAt?: number }>;

/** How long after each failure a device that moved tells it again to the space that it left. */
const TELL_AGAIN_MS = [5_000, 30_000, 120_000, 300_000];

/** After these an account may be linked: the answer was lost, now or the time before. */
const LINK_IN_DOUBT: ReadonlySet<SyncErrorKind> = new Set([
  'offline',
  'unavailable',
  'invalid_grant',
]);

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

function parsePlace(saved: unknown): Place | undefined {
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

function parseMembership(text: string): Membership | undefined {
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return undefined; // Without the error, which quotes the text.
  }
  const place = parsePlace(saved);
  const previous = isRecord(saved) ? parsePlace(saved.previous) : undefined;
  return place && { ...place, ...(previous !== undefined && { previous }) };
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
  /** It must not end the move meanwhile. */
  let isGoingBack = false;
  /** What was last read or written. Undefined before that, and if it can't be read. */
  let knownText: string | null | undefined;
  let membership: Membership | undefined;
  let state: MembershipState | undefined;
  /** The server said that this one no longer works. It never will again. */
  let oldCode: string | undefined;
  /** An older server, which can't say it, was asked about this one. */
  let unknownCode: string | undefined;
  /** What the last ticket of a membership said of Google. */
  let lastSaid: SaidOfGoogle | undefined;
  /** How many times this tab changed the account. A ticket asked for before says what was before. */
  let accountChanges = 0;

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
      ...(lastSaid?.id === next.id
        ? { google: lastSaid.google, spaceMovedAt: lastSaid.spaceMovedAt }
        : {}),
      ...(next.previous !== undefined && { isMoving: true }),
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
  function learnGoogle(said: SaidOfGoogle) {
    if (membership?.id !== said.id) {
      return; // Late: it is about a place that this device has left.
    }
    lastSaid = said;
    if (
      state?.status === 'member' &&
      (state.google !== said.google || state.spaceMovedAt !== said.spaceMovedAt)
    ) {
      state = toState(membership);
      tellWatchers();
    }
  }

  /** Notes that this device changed the space's account. */
  function changeGoogle(id: string, google: GoogleAccess) {
    accountChanges++;
    learnGoogle({ id, google });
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
    const changesBefore = accountChanges;
    const answer = await client.getTicket(token, signal, asked?.code);
    if (asked !== undefined && !('error' in answer)) {
      learnCode(asked, wasSettled, answer.codeIsCurrent);
      if (changesBefore === accountChanges) {
        learnGoogle({ id, google: answer.google, spaceMovedAt: answer.spaceMovedAt });
      }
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

  /** Once moved. Nobody waits for it, but until it is done the other devices don't know. */
  async function giveUpOldPlace(token: string, failures = 0): Promise<void> {
    const answer = await client.disconnect(token, true);
    const wait = TELL_AGAIN_MS[failures];
    const mayWorkLater =
      'error' in answer && (answer.error === 'offline' || answer.error === 'unavailable');
    if (mayWorkLater && wait !== undefined) {
      setTimeout(() => void giveUpOldPlace(token, failures + 1), wait);
    }
  }

  /**
   * Whether the token of `kept` no longer works. For one that another tab has just got it means that both
   * got into the same space: there the server only knows the last token, which only it can tell. Undefined
   * if there is no answer.
   */
  async function isReplaced(kept: Place): Promise<boolean | undefined> {
    try {
      const answer = await withTimeLimit(SYNC_LIMIT_MS, (signal) =>
        client.getTicket(kept.token, signal),
      );
      return 'error' in answer && answer.error === 'revoked';
    } catch {
      return undefined;
    }
  }

  /**
   * Keeps a way into a space as this device's place, unless the one that another tab got is good.
   * `leaving`: the ID of the place that the device had when it asked, which is kept too.
   */
  async function settle(
    entry: Way,
    isWanted: boolean,
    leaving?: string,
  ): Promise<'kept' | 'notSaved' | 'notWanted' | 'inAnother'> {
    refresh();
    const kept = membership;
    const isAsBefore = kept?.id === leaving;
    if (isAsBefore ? !isWanted : kept === undefined) {
      void client.disconnect(entry.token); // If it fails, the server keeps a place nobody uses.
      return 'notWanted';
    }
    const isLast = isAsBefore || kept === undefined || (await isReplaced(kept));
    refresh();
    if (membership?.id !== kept?.id) {
      return settle(entry, isWanted, leaving); // Another tab changed it meanwhile.
    }
    if (isLast !== true) {
      if (isLast === false) {
        void client.disconnect(entry.token); // Nothing was sent to that space.
      }
      return 'inAnother';
    }
    const { token, code } = entry;
    const place: Place = { code, token, id: newId(), codeMayBeOld: false, asking: [] };
    const asking = membership?.asking ?? [];
    if (isAsBefore) {
      return save({ ...place, previous: membership }) ? 'kept' : 'notSaved';
    }
    // With Google the server doesn't say the code. The one of the other tab is probably still good.
    const isDoubted = code === undefined && membership?.code !== undefined;
    const isSaved = save({
      ...place,
      ...(isDoubted && { code: membership?.code, codeMayBeOld: true, asking }),
      previous: membership?.previous,
    });
    return isSaved ? 'kept' : 'notSaved';
  }

  /**
   * Asks for a way into a space, and keeps it as this device's place. `leaving`: the ID of the place that
   * it has now, which is kept too. Without it, the device must be in no space.
   */
  async function enter<Entered extends Way>(
    ask: (leaving?: string) => Promise<Entered | Readonly<{ error: SyncErrorKind }>>,
    signal?: AbortSignal,
    leaving?: string,
  ): Promise<
    | Readonly<{ entry: Entered; isSaved: boolean }>
    | Readonly<{ error: MembershipErrorKind | 'cancelled' }>
  > {
    const { status } = refresh();
    if (status === 'unreadable') {
      return { error: 'storage' };
    }
    if (membership?.id !== leaving) {
      return { error: leaving === undefined ? 'already_member' : 'not_member' };
    }
    if (membership?.previous !== undefined) {
      return { error: 'busy' }; // One move at a time: only one place before can be kept.
    }
    if (!canSave()) {
      return { error: 'storage' };
    }
    const entry = await ask(membership?.token);
    const isWanted = signal?.aborted !== true;
    if ('error' in entry) {
      return isWanted ? entry : { error: 'cancelled' };
    }
    const end = await settle(entry, isWanted, leaving);
    if (!isWanted) {
      return { error: 'cancelled' };
    }
    switch (end) {
      case 'notWanted':
        return { error: 'not_member' }; // Another tab left, which the person asked for later.
      case 'inAnother':
        return { error: 'already_member' };
      default:
        return { entry, isSaved: end === 'kept' };
    }
  }

  async function enterWithCode(...how: Parameters<typeof enter<Entry>>): Promise<MembershipAnswer> {
    const answer = await enter(...how);
    if ('error' in answer) {
      return answer;
    }
    const code = formatSyncCode(answer.entry.code);
    return answer.isSaved ? { code } : { error: 'not_saved', code };
  }

  /** Gets in with Google, which brings no code: if it can't be kept, signing in again gives another. */
  async function enterByGoogle(
    proof: GoogleProof,
    signal: AbortSignal,
    leaving?: string,
  ): Promise<EntryAnswer> {
    const answer = await enter((token) => client.enterWithGoogle(proof, token), signal, leaving);
    if ('error' in answer) {
      return answer;
    }
    if (!answer.isSaved) {
      void client.disconnect(answer.entry.token);
      return { error: 'storage' };
    }
    return { entered: true };
  }

  /** The place `id`, if the device still has it and isn't moving. */
  function settledPlace(id: string): Place | Readonly<{ error: MembershipErrorKind }> {
    if (refresh().status === 'unreadable') {
      return { error: 'storage' };
    }
    if (membership?.id !== id) {
      return { error: 'not_member' };
    }
    return membership.previous === undefined ? membership : { error: 'busy' };
  }

  async function link(proof: GoogleProof, id: string): Promise<LinkAnswer> {
    const place = settledPlace(id);
    if ('error' in place) {
      return place;
    }
    const answer = await client.linkGoogle(place.token, proof);
    if (!('error' in answer)) {
      changeGoogle(id, 'this_device');
      return { linked: true };
    }
    if (LINK_IN_DOUBT.has(answer.error)) {
      const ticket = await withTimeLimit(SYNC_LIMIT_MS, (signal) =>
        client.getTicket(place.token, signal),
      ).catch(() => undefined);
      if (ticket !== undefined && !('error' in ticket) && ticket.google === 'this_device') {
        changeGoogle(id, 'this_device');
        return { linked: true };
      }
    }
    return answer;
  }

  return {
    getState: () => state ?? refresh(),
    tokenOf(id) {
      refresh();
      return membership?.id === id ? membership.token : undefined;
    },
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
    enterWithGoogle: (proof, signal) => alone(() => enterByGoogle(proof, signal)),
    linkGoogle: (proof, id) => alone(() => link(proof, id)),
    unlinkGoogle: (id) =>
      alone(async () => {
        const place = settledPlace(id);
        if ('error' in place) {
          return place;
        }
        const answer = await client.unlinkGoogle(place.token);
        if ('error' in answer) {
          return answer;
        }
        changeGoogle(id, 'none');
        return {};
      }),
    moveWithGoogle: (proof, id, signal) =>
      alone(async () => {
        const answer = await enterByGoogle(proof, signal, id);
        // Another device has linked the account to this very space since it was asked.
        return 'error' in answer && answer.error === 'already_here' ? link(proof, id) : answer;
      }),
    finishMove(id) {
      refresh();
      const now = membership;
      if (isGoingBack || now?.id !== id || now.previous === undefined || !firstSync.isDone(id)) {
        return;
      }
      // Here first: the other way round, closing the app in between would offer a place that is gone.
      if (save({ ...now, previous: undefined })) {
        void giveUpOldPlace(now.previous.token);
      }
    },
    goBack: (id) =>
      alone(async () => {
        refresh();
        const now = membership;
        if (now?.id !== id || now.previous === undefined) {
          return { error: 'not_member' };
        }
        isGoingBack = true;
        const isGone = await isReplaced(now.previous).finally(() => (isGoingBack = false));
        refresh();
        if (membership?.id !== id || membership.previous === undefined) {
          return { error: 'not_member' }; // Another tab ended the move, or went back.
        }
        const { previous, ...here } = membership;
        if (isGone === true) {
          return { error: save(here) ? 'old_place_gone' : 'storage' };
        }
        // Another ID, as when joining again: the first sync decides about what both spaces had.
        if (!save({ ...previous, id: newId() })) {
          return { error: 'storage' };
        }
        void client.disconnect(here.token);
        return {};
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
          changeGoogle(before.id, 'none');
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
        const previous = membership?.previous;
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
        if (previous !== undefined) {
          void client.disconnect(previous.token);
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
        // While it moves, it isn't up to date with this space yet.
        if (!firstSync.isDone(before.id) || before.previous !== undefined) {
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
