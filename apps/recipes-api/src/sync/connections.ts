import type { RoomSocket } from 'cloudflare:workers';
import { isRecord } from '../guard/parse';
import type { Database } from './database';
import type { TicketOwner } from './tickets';

/** Set by the Worker after it checked the ticket: the `sync_devices` entry behind a connection. */
export const SYNC_DEVICE_HEADER = 'X-Sync-Device';

/** Close code for "this device no longer has access". */
export const CLOSE_REVOKED = 4001;

// Minimal shapes of the Durable Object types we use.
export interface SpaceRoom {
  fetch(request: Request): Promise<Response>;
  closeRevoked(spaceId: string): Promise<void>;
}

export interface SpaceRooms {
  idFromName(name: string): unknown;
  get(id: unknown): SpaceRoom;
}

function roomOf(rooms: SpaceRooms, spaceId: string): SpaceRoom {
  return rooms.get(rooms.idFromName(spaceId));
}

/** Hands an upgrade request to the room of the ticket's own space. */
export function enterRoom(
  rooms: SpaceRooms,
  { syncDevice, spaceId }: TicketOwner,
  request: Request,
): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set(SYNC_DEVICE_HEADER, syncDevice);
  return roomOf(rooms, spaceId).fetch(new Request(`https://sync/${spaceId}`, { headers }));
}

/**
 * Asks a space's room to close the connections of removed devices. It never throws: the devices are
 * already removed, and failing would lose the new code or token the caller is about to receive.
 * If both tries fail, the room catches up on the next connection or its next access check.
 */
export async function closeRevoked(rooms: SpaceRooms, spaceId: string): Promise<void> {
  try {
    await roomOf(rooms, spaceId).closeRevoked(spaceId);
  } catch {
    // A room that failed needs a new stub, so look it up again.
    await roomOf(rooms, spaceId)
      .closeRevoked(spaceId)
      .catch((error: unknown) => console.error('Could not close revoked connections', error));
  }
}

/** The device behind a connection, or undefined once it was cut off. */
export function deviceOf(socket: RoomSocket): string | undefined {
  const attachment = socket.deserializeAttachment();
  return isRecord(attachment) && typeof attachment.syncDevice === 'string'
    ? attachment.syncDevice
    : undefined;
}

/** `WebSocket.OPEN`, which Node's types don't know as a constant here. */
const OPEN = 1;

/** Whether a connection may still be used: neither side closed it and it was not cut off. */
export function isLive(socket: RoomSocket): boolean {
  const attachment = socket.deserializeAttachment();
  return socket.readyState === OPEN && !(isRecord(attachment) && attachment.cutOff === true);
}

/**
 * Closes a connection and marks it. The runtime keeps listing and reading a closed socket until the
 * other side answers, which a hostile client may never do, so the room must be able to skip it.
 */
export function cutOff(socket: RoomSocket): void {
  socket.serializeAttachment({ cutOff: true });
  socket.close(CLOSE_REVOKED, 'revoked');
}

/**
 * Cuts off every connection whose device is no longer in the space. The caller lists the sockets
 * before the database is read, so a device that joins meanwhile is not mistaken for a removed one.
 */
export async function cutOffRevoked(
  db: Database,
  spaceId: string,
  sockets: readonly RoomSocket[],
): Promise<void> {
  const open = sockets.filter((socket) => deviceOf(socket) !== undefined);
  if (open.length === 0) return;
  const { results } = await db
    .prepare('SELECT id FROM sync_devices WHERE space_id = ?')
    .bind(spaceId)
    .all();
  const allowed = new Set(results.map((row) => (isRecord(row) ? row.id : undefined)));
  for (const socket of open) {
    if (!allowed.has(deviceOf(socket))) cutOff(socket);
  }
}

/**
 * Lets an already accepted connection stay if its device is still in the space, and says whether it
 * was. The order matters: here the socket is listed first and the device checked after, while
 * revoking removes the device first and asks for the sockets after. Whichever starts first, one of
 * the two sees the other, so a removed device can't slip in between.
 */
export async function admit(
  db: Database,
  { syncDevice, spaceId }: TicketOwner,
  socket: RoomSocket,
  sockets: readonly RoomSocket[],
): Promise<boolean> {
  // The runtime keeps the attachment while the room sleeps.
  socket.serializeAttachment({ syncDevice });
  try {
    await cutOffRevoked(db, spaceId, sockets);
  } catch (error) {
    cutOff(socket);
    throw error;
  }
  return deviceOf(socket) !== undefined;
}
