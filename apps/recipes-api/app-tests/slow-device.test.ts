import { expect, it } from 'vitest';
import { CLOSE } from '../src/sync/connections';
import { REPLY_MS } from '../src/sync/reply-waits';
import { until } from './device';
import { fillWith, recipe } from './recipes';
import { useSpaces } from './spaces';

// The room's timer is short, and its clock jumps, instead of waiting for 30 seconds.
const { addDevice, inspect, untilEqual } = useSpaces({ REPLY_SECONDS: 1 });

/** The start of a message to the room that answers one of its questions. */
const isAnswer = (message: string) => /^S?\n\["[^"]+",0,/.test(message);
const isQuestion = (message: string) => /^S\n\["[^"]+",4,/.test(message);

it('tries again when its answers take too long, and gets everything in once they do not', async () => {
  const slow = await addDevice({
    isKnown: true,
    fill: fillWith(5, (title) => recipe({ title })),
  });
  slow.isTooSlow = isAnswer;
  await until(() => expect(slow.received.some(isQuestion)).toBe(true));
  await inspect(`clock/${REPLY_MS}`, { method: 'POST' });
  await until(() => expect(slow.closeCodes).toEqual([CLOSE.unchecked]));
  expect(slow.state).toMatchObject({ status: 'waiting', reason: 'serverBusy' });
  slow.isTooSlow = () => false;
  await untilEqual(slow);
  expect(slow.tickets).toBe(2);

  // The other device sees all of it, although it never came in the first connection.
  const other = await addDevice({ code: slow.code });
  await untilEqual(slow, other);
  expect(other.store.getRowIds('recipes')).toHaveLength(5);
});
