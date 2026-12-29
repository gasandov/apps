import { createMergeableStore, type MergeableStore } from 'tinybase';

/** The store that connects to the server (decision 0028). In memory only, and without private data. */
export type Relay = MergeableStore;

const waitingForDownload = new WeakSet<Relay>();
type Space = Readonly<{ id?: string; createdAt?: number }>;
const spaces = new WeakMap<object, Space>();

/**
 * Creates the empty store to connect to the server. No schema, so it adds no
 * default values.
 *
 * It takes changes from the server however far ahead of this device's clock
 * they are: the room has already refused the wrong ones. If the relay refused
 * more, because this clock is behind, it would never be equal to the server and
 * they would exchange messages forever. `copyFromRelay` keeps those changes out
 * of the saved store until their time comes.
 *
 * `spaceCreatedAt` is when its space was created, by the server's clock (ms). Without it,
 * everything is uploaded, also what `held-back.ts` would leave out. `spaceId` is what this device
 * calls the space (`SyncAccess`). Without it, no new row of a photo is uploaded (`photo-places.ts`).
 */
export function createRelay(spaceCreatedAt?: number, spaceId?: string): Relay {
  const relay = createMergeableStore(undefined, undefined, Infinity);
  spaces.set(relay, { id: spaceId, createdAt: spaceCreatedAt });
  return relay;
}

/** When the space of this relay was created. Undefined if that isn't known, or it is another store. */
export const spaceDateOf = (store: object): number | undefined => spaces.get(store)?.createdAt;

/** The space of this relay. Undefined if that isn't known, or it is another store. */
export const spaceIdOf = (store: object): string | undefined => spaces.get(store)?.id;

export const isRelay = (store: object): boolean => spaces.has(store);

/**
 * The relay of a device that has never synced with this space. Nothing can be
 * copied to it until `endFirstSync`, whatever happens in between.
 */
export function createFirstRelay(spaceCreatedAt?: number, spaceId?: string): Relay {
  const relay = createRelay(spaceCreatedAt, spaceId);
  waitingForDownload.add(relay);
  return relay;
}

/** Whether nothing can be copied to this relay yet. */
export function needsFirstDownload(relay: Relay): boolean {
  return waitingForDownload.has(relay);
}

/** Only for `endFirstSync`. */
export function allowUploads(relay: Relay): void {
  waitingForDownload.delete(relay);
}

/** Throws if copying to the relay now could delete samples that others use. */
export function assertCanUpload(relay: Relay): void {
  if (needsFirstDownload(relay)) {
    throw new Error('Nothing can be uploaded before endFirstSync returns true');
  }
}
