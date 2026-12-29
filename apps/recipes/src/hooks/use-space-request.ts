import { useEffect, useRef, useState } from 'react';

import type { MembershipAnswer, MembershipErrorKind } from '@/lib/sync/membership';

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

export function requestAfter(answer: MembershipAnswer): SpaceRequest {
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
 * Creating or joining a space, or replacing its code, for a dialog that may be closed before the
 * answer comes. A new code can't be cancelled: it is kept, and the card shows it later.
 */
export function useSpaceRequest() {
  const [request, setRequest] = useState<SpaceRequest>({ status: 'idle' });
  // Not state: `cancel` and the cleanup need the one that is running now, and it is never shown.
  const running = useRef<AbortController>(undefined);
  // A dialog that is replaced by another, as a second link does, can't tell how its request ended.
  useEffect(() => () => running.current?.abort(), []);
  return {
    request,
    /** `onDone` is called also if the dialog is closed by then, unless it was cancelled. */
    async start(
      ask: (signal: AbortSignal) => Promise<MembershipAnswer>,
      onDone: (isSaved: boolean) => void,
    ) {
      const controller = new AbortController();
      running.current = controller;
      setRequest({ status: 'pending' });
      const next = requestAfter(await ask(controller.signal));
      if (controller.signal.aborted) {
        return;
      }
      setRequest(next);
      if (next.status === 'done') {
        onDone(next.isSaved);
      }
    },
    /** Nobody waits for the answer any more. */
    cancel: () => running.current?.abort(),
    /** Forgets the last answer, or what was cancelled. What is still being asked goes on. */
    reset() {
      const isCancelled = running.current?.signal.aborted === true;
      setRequest((current) =>
        current.status === 'pending' && !isCancelled ? current : { status: 'idle' },
      );
    },
  };
}
