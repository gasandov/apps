import type { GoogleProof } from './client';
import type { GoogleSignIn, SignInProblem } from './google-sign-in';
import type { EntryAnswer, LinkAnswer, MembershipErrorKind, MembershipStore } from './membership';
import { hasLink, type TakenLink } from './sync-link';

type Step = 'enter' | 'create' | 'link' | 'move';

/**
 * Signing in with Google, to get into the space of the account or to let the account into the one that
 * this device is in: what the person sees of it.
 */
export type GoogleEntryState =
  /** Before leaving for Google. `problem`: how the last time ended, until the person sees it. */
  | Readonly<{ status: 'idle'; problem?: SignInProblem }>
  | Readonly<{ status: 'leaving' }>
  /**
   * It stayed on the page. `notSaved`: something isn't written on this device yet, and leaving could
   * lose it.
   */
  | Readonly<{ status: 'notLeft'; reason: 'notSaved' | 'storage' | 'not_asked' }>
  | Readonly<{ status: 'entering' | 'creating' | 'linking' | 'moving' }>
  /** The account has no space. Nobody creates one without asking. */
  | Readonly<{ status: 'asking' }>
  /** The account has a space, and this device is in another one. Nobody moves without asking. */
  | Readonly<{ status: 'askingMove' }>
  /** `retry` asks the same again. Without it, only signing in again may help. */
  | Readonly<{ status: 'failed'; error: MembershipErrorKind; retry?: Step }>
  /** `hasLostCode`: this tab had asked to create the space, and its code never came. */
  | Readonly<{ status: 'entered'; hasLostCode?: true }>
  /** The account opens the space that this device is in. */
  | Readonly<{ status: 'linked' }>
  /** As `SpaceRequest`: without `isSaved` this device isn't in the space, and the code is nowhere else. */
  | Readonly<{ status: 'created'; code: string; isSaved: boolean }>;

export type GoogleEntry = Readonly<{
  /** The same object until something changes. */
  getState: () => GoogleEntryState;
  watch: (onChange: () => void) => () => void;
  /** The person opens the dialog: forgets how the last time ended. */
  reset: () => void;
  /**
   * Goes to Google, once all is saved on this device. `save` is true only if it surely is. `place`: the
   * ID of the device's place in a space, if it has one. The answer is only good for that one.
   */
  leave: (save: () => Promise<boolean>, place?: string) => Promise<void>;
  /** Goes on with what Google said. The person agreed to join before leaving. */
  arrive: (link: Exclude<TakenLink, { kind: 'code' }>) => Promise<void>;
  /** For a person who comes back without an answer. */
  noteReturn: () => void;
  /** The person wants a space for the account. */
  create: () => Promise<void>;
  /** The person wants this device to change to the account's space. */
  move: () => Promise<void>;
  /** The same again, after a failure that has `retry`. */
  retry: () => Promise<void>;
  /**
   * Nobody waits any more. If the server lets the device in, it leaves. A creation goes on, and so does
   * linking, which the card then shows.
   */
  cancel: () => void;
}>;

type Deps = Readonly<{
  membership: Pick<
    MembershipStore,
    'enterWithGoogle' | 'createWithGoogle' | 'linkGoogle' | 'moveWithGoogle'
  >;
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
  /** What the sign-in was started for: the device's place then. */
  let place: string | undefined;
  let waiting: AbortController | undefined;

  function setState(next: GoogleEntryState) {
    state = next;
    [...watchers].forEach((watcher) => watcher());
  }

  const fail = (error: MembershipErrorKind, step: Step) =>
    setState({ status: 'failed', error, ...(MAY_WORK_LATER.has(error) && { retry: step }) });

  /** Without this the page could still leave later, while the person is writing something. */
  function stopLeaving() {
    stay();
    signIn.end();
  }

  /** Asks with the sign-in that there is. Undefined if nobody waits for the answer any more. */
  async function ask<Answer>(
    status: 'entering' | 'linking' | 'moving',
    send: (proof: GoogleProof, signal: AbortSignal) => Promise<Answer>,
  ): Promise<Answer | undefined> {
    if (proof === undefined || state.status === status) {
      return undefined;
    }
    const controller = new AbortController();
    waiting = controller;
    setState({ status });
    const answer = await send(proof, controller.signal);
    return controller.signal.aborted ? undefined : answer;
  }

  /** Shows how a step ended, but for the refusals that are a question. */
  function finish(answer: EntryAnswer | LinkAnswer, step: Step) {
    if ('error' in answer) {
      if (answer.error !== 'cancelled') {
        fail(answer.error, step);
      }
      return;
    }
    proof = undefined;
    if ('linked' in answer) {
      setState({ status: 'linked' });
    } else {
      setState({ status: 'entered', ...(signIn.takeLostCode() && { hasLostCode: true }) });
    }
  }

  async function enter() {
    const answer = await ask('entering', membership.enterWithGoogle);
    if (answer !== undefined && 'error' in answer && answer.error === 'account_without_space') {
      setState({ status: 'asking' });
    } else if (answer !== undefined) {
      finish(answer, 'enter');
    }
  }

  async function link() {
    const id = place;
    if (id === undefined) {
      return;
    }
    const answer = await ask('linking', (own) => membership.linkGoogle(own, id));
    if (answer !== undefined && 'error' in answer && answer.error === 'account_has_space') {
      setState({ status: 'askingMove' });
    } else if (answer !== undefined) {
      finish(answer, 'link');
    }
  }

  async function move() {
    const id = place;
    if (id === undefined) {
      return;
    }
    const answer = await ask('moving', (own, signal) => membership.moveWithGoogle(own, id, signal));
    if (answer !== undefined) {
      finish(answer, 'move');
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
      signIn.takeLostCode(); // This one came.
      setState({ status: 'created', code: answer.code, isSaved: !('error' in answer) });
    } else if (answer.error === 'account_has_space') {
      await enter(); // Another device has just created it, and the person agreed to join one.
    } else if (answer.error !== 'cancelled') {
      if (answer.error === 'offline' || answer.error === 'unavailable') {
        signIn.noteLostCode();
      }
      fail(answer.error, 'create');
    }
  }

  const steps: Readonly<Record<Step, () => Promise<void>>> = { enter, create, link, move };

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
    async leave(save, from) {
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
        address = await signIn.begin(from);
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
    async arrive(answer) {
      const result = signIn.end(answer);
      if (result === undefined) {
        return;
      }
      if ('problem' in result) {
        setState({ status: 'idle', problem: result.problem });
        return;
      }
      ({ proof, place } = result);
      await (place === undefined ? enter() : link());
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
    move,
    retry: async () => {
      if (state.status === 'failed' && state.retry !== undefined) {
        await steps[state.retry]();
      }
    },
    cancel() {
      if (state.status === 'leaving') {
        stopLeaving();
      }
      waiting?.abort();
      if (state.status !== 'creating') {
        proof = undefined;
        setState(IDLE);
      }
    },
  };
}
