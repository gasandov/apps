import type { GoogleProof } from './client';
import type { GoogleSignIn, SignInProblem } from './google-sign-in';
import type { MembershipErrorKind, MembershipStore } from './membership';
import { hasLink, type TakenLink } from './sync-link';

/** Getting into a space with Google, on a device that isn't in one: what the person sees of it. */
export type GoogleEntryState =
  /** Before leaving for Google. `problem`: how the last time ended, until the person sees it. */
  | Readonly<{ status: 'idle'; problem?: SignInProblem }>
  | Readonly<{ status: 'leaving' }>
  /**
   * It stayed on the page. `notSaved`: something isn't written on this device yet, and leaving could
   * lose it.
   */
  | Readonly<{ status: 'notLeft'; reason: 'notSaved' | 'storage' | 'not_asked' }>
  | Readonly<{ status: 'entering' | 'creating' }>
  /** The account has no space. Nobody creates one without asking. */
  | Readonly<{ status: 'asking' }>
  /** `retry` asks the same again. Without it, only signing in again may help. */
  | Readonly<{ status: 'failed'; error: MembershipErrorKind; retry?: 'enter' | 'create' }>
  | Readonly<{ status: 'entered' }>
  /** As `SpaceRequest`: without `isSaved` this device isn't in the space, and the code is nowhere else. */
  | Readonly<{ status: 'created'; code: string; isSaved: boolean }>;

export type GoogleEntry = Readonly<{
  /** The same object until something changes. */
  getState: () => GoogleEntryState;
  watch: (onChange: () => void) => () => void;
  /** The person opens the dialog: forgets how the last time ended. */
  reset: () => void;
  /** Goes to Google, once all is saved on this device. `save` is true only if it surely is. */
  leave: (save: () => Promise<boolean>) => Promise<void>;
  /** Goes on with what Google said. The person agreed to join before leaving. */
  arrive: (link: Exclude<TakenLink, { kind: 'code' }>) => Promise<void>;
  /** For a person who comes back without an answer. */
  noteReturn: () => void;
  /** The person wants a space for the account. */
  create: () => Promise<void>;
  /** The same again, after a failure that has `retry`. */
  retry: () => Promise<void>;
  /** Nobody waits any more. If the server lets the device in, it leaves; a creation goes on. */
  cancel: () => void;
}>;

type Deps = Readonly<{
  membership: Pick<MembershipStore, 'enterWithGoogle' | 'createWithGoogle'>;
  signIn: GoogleSignIn;
  isOnline: () => boolean;
  /** Leaves the page. `onReturn`: the browser brought it back as it was. */
  goTo: (address: string, onReturn: () => void) => void;
  /** Stays on the page, if `goTo` hasn't left it yet. */
  stay: () => void;
}>;

/** If the page is still here after this, the browser or the person stopped it from leaving. */
export const LEAVE_LIMIT_MS = 10_000;

/** After these the same sign-in may still be good. */
const MAY_WORK_LATER: ReadonlySet<MembershipErrorKind> = new Set([
  'bot_check',
  'offline',
  'unavailable',
  'storage',
  'busy',
]);
const IDLE: GoogleEntryState = { status: 'idle' };

export function createGoogleEntry({ membership, signIn, isOnline, goTo, stay }: Deps): GoogleEntry {
  const watchers = new Set<() => void>();
  let state = IDLE;
  /** Only in memory: if the page loads again, the person signs in again. */
  let proof: GoogleProof | undefined;
  let entering: AbortController | undefined;

  function setState(next: GoogleEntryState) {
    state = next;
    [...watchers].forEach((watcher) => watcher());
  }

  const fail = (error: MembershipErrorKind, step: 'enter' | 'create') =>
    setState({ status: 'failed', error, ...(MAY_WORK_LATER.has(error) && { retry: step }) });

  /** Without this the page could still leave later, while the person is writing something. */
  function stopLeaving() {
    stay();
    signIn.end();
  }

  async function enter() {
    if (proof === undefined || state.status === 'entering') {
      return;
    }
    const controller = new AbortController();
    entering = controller;
    setState({ status: 'entering' });
    const answer = await membership.enterWithGoogle(proof, controller.signal);
    if (controller.signal.aborted) {
      return;
    }
    if ('entered' in answer) {
      proof = undefined;
      setState({ status: 'entered' });
    } else if (answer.error === 'account_without_space') {
      setState({ status: 'asking' });
    } else if (answer.error !== 'cancelled') {
      fail(answer.error, 'enter');
    }
  }

  async function create() {
    if (proof === undefined || state.status === 'creating') {
      return;
    }
    setState({ status: 'creating' });
    const answer = await membership.createWithGoogle(proof);
    if ('code' in answer) {
      proof = undefined;
      setState({ status: 'created', code: answer.code, isSaved: !('error' in answer) });
    } else if (answer.error === 'account_has_space') {
      await enter(); // Another device has just created it, and the person agreed to join one.
    } else if (answer.error !== 'cancelled') {
      fail(answer.error, 'create');
    }
  }

  return {
    getState: () => state,
    watch(onChange) {
      watchers.add(onChange);
      return () => watchers.delete(onChange);
    },
    reset() {
      if (state.status !== 'creating') {
        setState(IDLE);
      }
    },
    async leave(save) {
      if (state.status === 'leaving') {
        return;
      }
      if (!isOnline()) {
        setState({ status: 'notLeft', reason: 'not_asked' });
        return;
      }
      const leaving: GoogleEntryState = { status: 'leaving' };
      /** The person hasn't closed it. */
      const isStillLeaving = () => state === leaving;
      const isLeavingAgain = () => state.status === 'leaving';
      setState(leaving);
      let address: string;
      try {
        address = await signIn.begin();
      } catch {
        setState({ status: 'notLeft', reason: 'storage' });
        return;
      }
      // The last thing before leaving, so that nothing new can be left unsaved.
      const isSaved = await save();
      if (!isStillLeaving()) {
        if (!isLeavingAgain()) {
          signIn.end(); // Unless it is of another one, that the person has just started.
        }
        return;
      }
      if (!isSaved) {
        signIn.end();
        setState({ status: 'notLeft', reason: 'notSaved' });
        return;
      }
      goTo(address, () => {
        if (isStillLeaving()) {
          signIn.end();
          setState({ status: 'idle', problem: 'noAnswer' });
        }
      });
      setTimeout(() => {
        if (isStillLeaving()) {
          stopLeaving();
          setState(IDLE);
        }
      }, LEAVE_LIMIT_MS);
    },
    async arrive(link) {
      const result = signIn.end(link);
      if (result === undefined) {
        return;
      }
      if ('problem' in result) {
        setState({ status: 'idle', problem: result.problem });
        return;
      }
      proof = result.proof;
      await enter();
    },
    noteReturn() {
      if (state.status !== 'idle' || hasLink()) {
        return; // It hasn't left yet, or an answer is about to be read.
      }
      const result = signIn.end();
      if (result !== undefined && 'problem' in result) {
        setState({ status: 'idle', problem: result.problem });
      }
    },
    create,
    retry: async () => {
      if (state.status === 'failed' && state.retry !== undefined) {
        await (state.retry === 'enter' ? enter() : create());
      }
    },
    cancel() {
      if (state.status === 'leaving') {
        stopLeaving();
      }
      entering?.abort();
      if (state.status !== 'creating') {
        proof = undefined;
        setState(IDLE);
      }
    },
  };
}
