import { useState } from 'react';

import type { MembershipAnswer, MembershipErrorKind } from '@/lib/sync/membership';

export type SpaceRequest =
  | Readonly<{ status: 'idle' | 'pending' }>
  | Readonly<{ status: 'failed'; error: MembershipErrorKind }>
  /** Without `isSaved` this device isn't in the space, and the code is nowhere else. */
  | Readonly<{ status: 'done'; code: string; isSaved: boolean }>;

export function requestAfter(answer: MembershipAnswer): SpaceRequest {
  if ('code' in answer) {
    return { status: 'done', code: answer.code, isSaved: !('error' in answer) };
  }
  return { status: 'failed', error: answer.error };
}

/** Creating or joining a space, for a dialog that may be closed before the answer comes. */
export function useSpaceRequest() {
  const [request, setRequest] = useState<SpaceRequest>({ status: 'idle' });
  return {
    request,
    /** `onDone` is called also if the dialog is closed by then: the code must be seen. */
    async start(ask: () => Promise<MembershipAnswer>, onDone: (isSaved: boolean) => void) {
      setRequest({ status: 'pending' });
      const next = requestAfter(await ask());
      setRequest(next);
      if (next.status === 'done') {
        onDone(next.isSaved);
      }
    },
    /** Forgets the last answer. What is still being asked goes on. */
    reset: () =>
      setRequest((current) => (current.status === 'pending' ? current : { status: 'idle' })),
  };
}
