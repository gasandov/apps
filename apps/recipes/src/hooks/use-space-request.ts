import { useEffect, useState, useSyncExternalStore } from 'react';

import { createSpaceRequest } from '@/lib/sync/space-request';

/** A `createSpaceRequest` of this component, which cancels it when it goes away. */
export function useSpaceRequest() {
  const [{ getState, watch, start, cancel, reset }] = useState(createSpaceRequest);
  // A dialog that is replaced by another, as a second link does, can't tell how its request ended.
  useEffect(() => cancel, [cancel]);
  return { request: useSyncExternalStore(watch, getState, getState), start, cancel, reset };
}
