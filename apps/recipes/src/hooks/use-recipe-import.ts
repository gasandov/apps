import { useEffect, useState, useSyncExternalStore } from 'react';

import { createImportJob } from '@/lib/import/import-job';

/** Runs one import (link, text, screenshot or video). One of the guest's daily imports per call. */
export function useRecipeImport() {
  const [job] = useState(createImportJob);
  const state = useSyncExternalStore(job.watch, job.getState, job.getState);
  useEffect(() => job.open(), [job]);
  return { ...state, start: job.start, reset: job.reset };
}
