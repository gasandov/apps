import type { RoomSocket } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { accessFor, CLOSE } from './connections';
import { createReplyWaits, MAX_HELD, REPLY_MS } from './reply-waits';

function createSocket(clientId: string) {
  let attachment: unknown = accessFor('device', clientId);
  let code: number | undefined;
  const socket: RoomSocket = {
    get readyState() {
      return code === undefined ? 1 : 3;
    },
    serializeAttachment: (value) => (attachment = value),
    deserializeAttachment: () => attachment,
    close: (closedWith) => (code = closedWith),
  };
  return { socket, code: () => code };
}

function setup() {
  let time = 0;
  const waits = createReplyWaits(() => time);
  const ask = (id: string, type: number, { socket }: ReturnType<typeof createSocket>) =>
    waits.sending(`["${id}",${type},{}]`, [socket]);
  const answer = (id: string, size: number, { socket }: ReturnType<typeof createSocket>) =>
    waits.received(`["${id}",0,"${'x'.repeat(size)}"]`, socket);
  return { ask, answer, later: (ms: number) => (time += ms) };
}

it('stops waiting for old questions behind one whose ID was used again', () => {
  const { ask, later } = setup();
  const [reused, old, other] = ['1', '2', '3'].map(createSocket);
  if (!reused || !old || !other) throw new Error('No sockets');
  ask('q.same', 4, reused);
  ask('q.old', 4, old);
  later(REPLY_MS / 2);
  ask('q.same', 4, reused);
  later(REPLY_MS / 2);
  ask('q.new', 4, other);
  expect(old.code()).toBe(CLOSE.unchecked);
  expect(reused.code()).toBeUndefined();
});

it('still counts what a question held when its ID is used again', () => {
  const { ask, answer } = setup();
  const [first, second, third] = ['1', '2', '3'].map(createSocket);
  if (!first || !second || !third) throw new Error('No sockets');
  ask('a.1', 4, first);
  answer('a.1', MAX_HELD * 0.6, first);
  ask('a.same', 5, first);
  ask('a.same', 4, second);
  ask('b.1', 4, third);
  answer('b.1', MAX_HELD * 0.6, third);
  expect(() => ask('b.2', 5, third)).toThrow();
  expect(third.code()).toBe(CLOSE.unchecked);
});

it('counts two pulls whose answers arrive before either asks its next question', () => {
  const { ask, answer } = setup();
  const [first, second] = ['1', '2'].map(createSocket);
  if (!first || !second) throw new Error('No sockets');
  ask('a.1', 4, first);
  ask('b.1', 4, second);
  answer('a.1', MAX_HELD * 0.6, first);
  answer('b.1', MAX_HELD * 0.6, second);
  ask('a.2', 5, first);
  expect(() => ask('b.2', 5, second)).toThrow();
  expect(second.code()).toBe(CLOSE.unchecked);
});

it('does not count a finished pull for others, nor for a new one with the same name', () => {
  const { ask, answer } = setup();
  const device = createSocket('1');
  for (let i = 0; i < 10; i++) {
    ask(`same.${i}a`, 4, device);
    answer(`same.${i}a`, MAX_HELD * 0.6, device);
    ask(`same.${i}b`, 5, device);
    answer(`same.${i}b`, 10, device);
  }
  expect(device.code()).toBeUndefined();
});
