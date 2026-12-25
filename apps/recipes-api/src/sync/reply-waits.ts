import type { RoomSocket } from 'cloudflare:workers';
import { cutOff, isLive, updateAttachment, waitedOf } from './connections';
import { countNested, MAX_MESSAGE } from './room-limits';

/**
 * How long the room waits for a device's answer. TinyBase waits 1 second by default, and a slow
 * phone that takes longer never gets its offline changes in, with no error anywhere.
 */
export const REPLY_MS = 30_000;
/** TinyBase's timer may end a moment before ours. */
const LATE_MS = REPLY_MS - 100;

/**
 * How long a connection may keep the room waiting, added up. The room can't sleep while it waits, and
 * all rooms share the free plan's active time: about 28 hours a day. So a device that never answers,
 * or always at the last moment, is cut off once it used this up, and needs one of its daily tickets
 * to go on. It also limits a connection to six open questions, of the 100 TinyBase allows in a room.
 */
export const MAX_WAITED_MS = 6 * REPLY_MS;

/**
 * Characters of answers that all unfinished pulls of a room may hold together, some 17 MB. A pull is
 * the room getting a device's changes with up to four questions; it keeps every answer until the last
 * one, even if the connection closes meanwhile.
 */
export const MAX_HELD = 2 * MAX_MESSAGE;
/** Characters that each object or array counts for: tiny cells take far more memory than text. */
const NESTED_WEIGHT = 30;

/** TinyBase's message types: what the room asks a device, and the device's answer. */
const ANSWER = 0;
/** The only question for everyone, so one answer is enough and nobody has to give it. */
const ASK_EVERYONE = 1;
const QUESTIONS = new Set([1, 4, 5, 6, 7, 8]);

/**
 * Reads the start of a message, `["pull.question",type,…`, without parsing all of it. Undefined if
 * TinyBase would not write it like that. The room must refuse those from devices: TinyBase would
 * still understand them, and they would not be counted here.
 */
export function readStart(message: string) {
  const [, id, pull, type] = /^\["(([-~.\w]{1,64}?)(?:\.[-\w]+)?)",(\d),/.exec(message) ?? [];
  return id && pull ? { id, pull, type: Number(type) } : undefined;
}

/** A question without an answer yet. */
interface Wait {
  readonly type: number;
  readonly since: number;
  readonly sockets: readonly RoomSocket[];
  /** Characters of the answers its pull already has. */
  readonly held: number;
}

const weigh = (answer: string) => answer.length + NESTED_WEIGHT * countNested(answer);

/** Limits how long devices keep the room waiting, and how much it holds meanwhile. */
export function createReplyWaits(now: () => number = Date.now) {
  const waits = new Map<string, Wait>();
  /** The pull that just got an answer. If it has another question, it asks before the next message. */
  let answered: { readonly pull: string; readonly held: number } | undefined;

  const addWaited = (socket: RoomSocket, ms: number) =>
    updateAttachment(socket, { waitedMs: waitedOf(socket) + ms });

  /** Why a connection may not be asked for more, if so. */
  function refusal(
    socket: RoomSocket,
    held: number,
  ): 'unchecked' | 'message_too_large' | undefined {
    if (held > MAX_HELD) return 'message_too_large';
    const all = [...waits.values()].reduce((sum, wait) => sum + wait.held, held);
    return all > MAX_HELD || waitedOf(socket) >= MAX_WAITED_MS ? 'unchecked' : undefined;
  }

  /**
   * Cuts off who did not answer in time. TinyBase has dropped their pull without telling anyone, so
   * otherwise their changes would never arrive. This needs no timer: after a pull fails, TinyBase
   * asks everyone again, which calls `sending`.
   */
  function cutOffLate(): void {
    for (const [id, { type, since, sockets }] of waits) {
      if (now() - since < LATE_MS) break;
      waits.delete(id);
      if (type !== ASK_EVERYONE) {
        sockets.filter(isLive).forEach((socket) => cutOff(socket, 'unchecked'));
      }
    }
  }

  return {
    /**
     * Called before the room sends something to `sockets`. The whole wait is counted at once and what
     * was not needed is given back later, because the room forgets this list when it sleeps. Throws if
     * nobody is left to answer: then TinyBase drops the pull, and what it holds, instead of waiting.
     */
    sending(message: string, sockets: readonly RoomSocket[]): void {
      const start = readStart(message);
      if (!start) throw new Error('Unknown kind of ID');
      if (!QUESTIONS.has(start.type)) return;
      cutOffLate();
      const held = answered?.pull === start.pull ? answered.held : 0;
      for (const socket of sockets.filter(isLive)) {
        const reason = refusal(socket, held);
        if (reason) cutOff(socket, reason);
        else addWaited(socket, REPLY_MS);
      }
      const asked = sockets.filter(isLive);
      if (asked.length === 0) throw new Error('Nobody to answer');
      waits.set(start.id, { type: start.type, since: now(), sockets: asked, held });
    },

    /** Called with each message that arrives from `socket`. */
    received(message: string, socket: RoomSocket): void {
      answered = undefined;
      cutOffLate();
      const start = readStart(message);
      const wait = start?.type === ANSWER ? waits.get(start.id) : undefined;
      if (!start || !wait?.sockets.includes(socket)) return;
      waits.delete(start.id);
      answered = { pull: start.pull, held: wait.held + weigh(message) };
      // One answer is enough, so it also settles the wait for the others that were asked.
      const unused = Math.max(0, REPLY_MS - (now() - wait.since));
      wait.sockets.forEach((asked) => addWaited(asked, -unused));
    },
  };
}
