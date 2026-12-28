import type { RoomSocket } from 'cloudflare:workers';
import { SYNC_PING } from '@apps/shared';
import { isRecord } from '../guard/parse';
import type { Database } from './database';
import type { TicketOwner } from './tickets';
import { DATABASE_MS, within } from './time-limit';

/** Set by the Worker after it checked the ticket: the `sync_devices` entry behind a connection. */
export const SYNC_DEVICE_HEADER = 'X-Sync-Device';

/** Why the room closed a connection. The app reads these codes, so don't reuse or renumber them. */
export const CLOSE = {
  /** This device no longer has access. */
  revoked: 4001,
  /** The space, or all of them together, used up the writes for today. Try after 00:00 UTC. */
  daily_rows: 4002,
  /**
   * A record or the space is too large. Sending it again won't help until the record gets smaller, or
   * enough is deleted: a deleted record still takes most of its room.
   */
  too_large: 4003,
  /** The device already has too many connections. Don't connect again until one of them closes. */
  too_many: 4004,
  /**
   * The room could not check who has access or whether it may write, or it could not tell that this
   * device was still there: no pings, or no answers. Try again.
   */
  unchecked: 4005,
  /** One message was too long, or had too many cells. Send the changes in smaller parts. */
  message_too_large: 4006,
  /** Something TinyBase's own client never sends, such as a value that it could not load again. */
  invalid: 4007,
  /**
   * Someone asked to delete the space, with all that the cloud has of it. It is done, or surely will be.
   * The devices keep their own data.
   */
  space_deleted: 4008,
} as const;

// Minimal shapes of the Durable Object types we use.
export interface SpaceRoom {
  fetch(request: Request): Promise<Response>;
  closeRevoked(spaceId: string): Promise<void>;
  deleteSpace(spaceId: string): Promise<void>;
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

/**
 * Has a space's room delete the space, itself included. Fails if it couldn't, or not yet: it may still
 * end by itself, and asking again does no harm (see space-deletion.ts).
 */
export async function deleteSpace(rooms: SpaceRooms, spaceId: string): Promise<void> {
  try {
    await roomOf(rooms, spaceId).deleteSpace(spaceId);
  } catch {
    // A room that failed needs a new stub, so look it up again.
    await roomOf(rooms, spaceId).deleteSpace(spaceId);
  }
}

/** Connections one device may have open, for example in several tabs. */
export const MAX_CONNECTIONS = 10;

/** What the room keeps with a connection, also while it sleeps. TinyBase reads only `context`. */
interface Attachment {
  readonly context: {
    readonly syncDevice: string;
    /** TinyBase's name for the connection. */
    readonly clientId: string;
  };
  /** When it opened or last sent a message. Automatic replies are not counted here. */
  readonly seenAt: number;
  /** How long it has kept the room waiting for answers (see reply-waits.ts). */
  readonly waitedMs: number;
}

/** A new connection's attachment. */
export function accessFor(syncDevice: string, clientId: string): Attachment {
  return { context: { syncDevice, clientId }, seenAt: Date.now(), waitedMs: 0 };
}

/** Changes part of a connection's attachment, unless it was closed or cut off. */
export function updateAttachment(
  socket: RoomSocket,
  change: Partial<Pick<Attachment, 'seenAt' | 'waitedMs'>>,
): void {
  const attachment = socket.deserializeAttachment();
  if (isRecord(attachment) && isLive(socket)) {
    socket.serializeAttachment({ ...attachment, ...change });
  }
}

function numberIn(socket: RoomSocket, field: 'seenAt' | 'waitedMs'): number {
  const attachment = socket.deserializeAttachment();
  const value = isRecord(attachment) ? attachment[field] : undefined;
  return typeof value === 'number' ? value : 0;
}

export const waitedOf = (socket: RoomSocket) => numberIn(socket, 'waitedMs');

/** The device behind a connection, or undefined once it was cut off. */
export function deviceOf(socket: RoomSocket): string | undefined {
  const attachment = socket.deserializeAttachment();
  const context = isRecord(attachment) ? attachment.context : undefined;
  return isRecord(context) && typeof context.syncDevice === 'string'
    ? context.syncDevice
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
export function cutOff(socket: RoomSocket, reason: keyof typeof CLOSE): void {
  socket.serializeAttachment({ cutOff: true });
  socket.close(CLOSE[reason], reason);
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
  const { results } = await within(
    DATABASE_MS,
    db.prepare('SELECT id FROM sync_devices WHERE space_id = ?').bind(spaceId).all(),
  );
  const allowed = new Set(results.map((row) => (isRecord(row) ? row.id : undefined)));
  for (const socket of open) {
    if (!allowed.has(deviceOf(socket))) cutOff(socket, 'revoked');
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
  spaceId: string,
  socket: RoomSocket,
  sockets: readonly RoomSocket[],
): Promise<boolean> {
  try {
    await cutOffRevoked(db, spaceId, sockets);
  } catch (error) {
    cutOff(socket, 'unchecked');
    throw error;
  }
  return deviceOf(socket) !== undefined;
}

/**
 * Whether a device has more connections than it may. Its newest is the one to close: closing the
 * oldest would make tabs that reconnect push each other out forever.
 */
export function hasTooMany(syncDevice: string, sockets: readonly RoomSocket[]): boolean {
  return sockets.filter((socket) => deviceOf(socket) === syncDevice).length > MAX_CONNECTIONS;
}

/**
 * Closes the connections of a device that have sent no ping or message for too long, to make room
 * for a new one. Phones and browsers often leave without closing. `lastReply` says when the room
 * last answered a ping by itself; a connection that never sent one counts from its last message, or
 * from when it opened. The app may connect again after this code, in case one was alive after all.
 */
export function cutOffLost(
  syncDevice: string,
  sockets: readonly RoomSocket[],
  lastReply: (socket: RoomSocket) => Date | null,
): void {
  const oldest = Date.now() - SYNC_PING.lostAfterMs;
  for (const socket of sockets) {
    if (deviceOf(socket) !== syncDevice) continue;
    const seenAt = Math.max(numberIn(socket, 'seenAt'), lastReply(socket)?.getTime() ?? 0);
    if (seenAt < oldest) cutOff(socket, 'unchecked');
  }
}
