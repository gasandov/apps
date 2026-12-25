import { SyncSpace } from './space';

export { app as default } from '../app';
export { DeviceCounter } from '../guard/device-counter';

const realNow = Date.now;

/** Test only: the real room, with a clock that can be moved forward. */
export class TestRoom extends SyncSpace {
  /** Moves this Worker's clock. The runtime's own, which dates automatic replies, stays the same. */
  setClock(aheadMs: number): void {
    Date.now = () => realNow() + aheadMs;
  }
}
