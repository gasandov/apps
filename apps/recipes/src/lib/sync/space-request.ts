import type { MembershipAnswer, MembershipErrorKind } from './membership';

export type SpaceRequest =
  | Readonly<{ status: 'idle' | 'pending' }>
  | Readonly<{ status: 'failed'; error: MembershipErrorKind; googleRemoved?: boolean }>
  /** Without `isSaved` this device isn't in the space, and the code is nowhere else. */
  | Readonly<{
      status: 'done';
      code: string;
      isSaved: boolean;
      googleRemoved?: boolean;
      /** Another request may replace it, or did. Only without `isSaved`. */
      mayBeOld?: boolean;
    }>;

function requestAfter(answer: MembershipAnswer): SpaceRequest {
  if ('code' in answer) {
    const { code, googleRemoved } = answer;
    return 'error' in answer
      ? { status: 'done', code, isSaved: false, googleRemoved, mayBeOld: answer.mayBeOld }
      : { status: 'done', code, isSaved: true, googleRemoved };
  }
  const { error, googleRemoved } = answer;
  return error === 'cancelled' ? { status: 'idle' } : { status: 'failed', error, googleRemoved };
}

/**
 * Creating or joining a space, or replacing its code, once at a time, for a dialog that may be closed
 * before the answer comes. A new code can't be cancelled: it is kept, and the card shows it later.
 */
export function createSpaceRequest() {
  const watchers = new Set<() => void>();
  let state: SpaceRequest = { status: 'idle' };
  /** The one that somebody waits for. */
  let running: AbortController | undefined;

  function setState(next: SpaceRequest) {
    state = next;
    watchers.forEach((watcher) => watcher());
  }

  return {
    getState: () => state,
    watch(watcher: () => void) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    /**
     * Does nothing while another one is running, as a second press can come before the button changes.
     * `onDone` is called also if the dialog is closed by then, unless it was cancelled.
     */
    async start(
      ask: (signal: AbortSignal) => Promise<MembershipAnswer>,
      onDone: (isSaved: boolean) => void,
    ): Promise<void> {
      if (running !== undefined) {
        return;
      }
      const own = new AbortController();
      running = own;
      setState({ status: 'pending' });
      let answer: MembershipAnswer;
      try {
        answer = await ask(own.signal);
      } catch (error) {
        console.error('The request for a space failed', error);
        answer = { error: 'unavailable' }; // Or the button would stay blocked.
      }
      const next = requestAfter(answer);
      if (running !== own) {
        return;
      }
      running = undefined;
      setState(next);
      if (next.status === 'done') {
        onDone(next.isSaved);
      }
    },
    /** Nobody waits for the answer any more. */
    cancel() {
      running?.abort();
      running = undefined;
    },
    /** Forgets the last answer, or what was cancelled. What is still being asked goes on. */
    reset() {
      if (running === undefined) {
        setState({ status: 'idle' });
      }
    },
  };
}
