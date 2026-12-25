import type { RoomSocket } from 'cloudflare:workers';
import { cutOff, isLive, updateAttachment, waitedOf } from './connections';

/**
 * How long the room waits for a device's answer. TinyBase waits 1 second by default, and a slow
 * phone that takes longer never gets its offline changes in, with no error anywhere.
 */
export const REPLY_MS = 30_000;

/**
 * How long a connection may keep the room waiting, added up. The room can't sleep while it waits, and
 * all rooms share the free plan's active time: about 28 hours a day. So a device that never answers,
 * or always at the last moment, is cut off and needs one of its daily tickets to go on. It also
 * limits a connection to six questions at a time, of the 100 that TinyBase allows in a room.
 */
export const MAX_WAITED_MS = 6 * REPLY_MS;

/** TinyBase's message types: what the room asks a device, and the device's answer. */
const ANSWER = 0;
const QUESTIONS = new Set([1, 4, 5, 6, 7, 8]);

/**
 * Reads the start of a message, `["id",type,…`, without parsing all of it. An ID that TinyBase would
 * not make has no match: the device chose it, and its question counts as never answered.
 */
function readStart(message: string): { id: string | undefined; type: number } {
  const [, id, type] = /^\["([-~.\w]{1,64})",(\d),/.exec(message) ?? [];
  return { id, type: Number(type) };
}

interface Wait {
  readonly since: number;
  readonly sockets: readonly RoomSocket[];
}

/** Counts how long each connection keeps the room waiting for answers. */
export function createReplyWaits(now: () => number = Date.now) {
  const waits = new Map<string, Wait>();

  const addWaited = (socket: RoomSocket, ms: number) =>
    updateAttachment(socket, { waitedMs: waitedOf(socket) + ms });

  return {
    /**
     * Called before the room sends something to `sockets`. The whole wait is counted at once and what
     * was not needed is given back later, because the room forgets this list when it sleeps. Throws if
     * nobody is left to answer: then TinyBase drops the question instead of waiting.
     */
    sending(message: string, sockets: readonly RoomSocket[]): void {
      const { id, type } = readStart(message);
      if (id !== undefined && !QUESTIONS.has(type)) return;
      for (const [old, { since }] of waits) {
        if (now() - since < REPLY_MS) break;
        waits.delete(old);
      }
      for (const socket of sockets) {
        if (waitedOf(socket) + REPLY_MS > MAX_WAITED_MS) cutOff(socket, 'unchecked');
        else addWaited(socket, REPLY_MS);
      }
      const asked = sockets.filter(isLive);
      if (asked.length === 0) throw new Error('Nobody to answer');
      if (id !== undefined) waits.set(id, { since: now(), sockets: asked });
    },

    /** Called with each message that arrives from `socket`. */
    received(message: string, socket: RoomSocket): void {
      const { id, type } = readStart(message);
      const wait = id === undefined || type !== ANSWER ? undefined : waits.get(id);
      if (id === undefined || !wait?.sockets.includes(socket)) return;
      waits.delete(id);
      // One answer is enough, so it also settles the wait for the others that were asked.
      const unused = Math.max(0, REPLY_MS - (now() - wait.since));
      wait.sockets.forEach((asked) => addWaited(asked, -unused));
    },
  };
}
