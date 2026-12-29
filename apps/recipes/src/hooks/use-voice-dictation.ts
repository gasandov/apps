import { useEffect, useState, useSyncExternalStore } from 'react';

import { createDictationJob } from '@/lib/voice/dictation-job';

/** Records one dictation and, once the user accepts it, turns it into a draft: one dictation is one import. */
export function useVoiceDictation() {
  const [job] = useState(createDictationJob);
  const { phase, seconds, liveText, audio, error } = useSyncExternalStore(
    job.watch,
    job.getState,
    job.getState,
  );
  useEffect(() => job.open(), [job]);

  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const ticker = setInterval(job.tick, 1000);
    return () => clearInterval(ticker);
  }, [phase, job]);

  const { start, stop, submit, discard } = job;
  const recordingUri = audio?.uri ?? null;
  return { phase, seconds, liveText, recordingUri, error, start, stop, submit, discard };
}
