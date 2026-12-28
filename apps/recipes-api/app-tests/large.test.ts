import { countNested, SYNC_MESSAGE_LIMITS } from '@apps/shared';
import { expect, it } from 'vitest';
import { PART_SIZE } from '@/store/upload-parts';
import { CLOSE } from '../src/sync/connections';
import type { Device } from './device';
import { fillWith, fullRecipe, recipe } from './recipes';
import { useSpaces } from './spaces';

const { addDevice, untilEqual } = useSpaces();

/** How full the room's limits get, from 0 to 1: characters, and objects and arrays. */
const fillOf = (message: string) => [
  message.length / SYNC_MESSAGE_LIMITS.characters,
  countNested(message) / SYNC_MESSAGE_LIMITS.nested,
];
const PART_FILL = PART_SIZE / SYNC_MESSAGE_LIMITS.characters;
/** The messages that carry recipes. */
const partsOf = ({ sent }: Device) =>
  sent.filter((message) => message.length > 100_000).map((message) => Math.max(...fillOf(message)));

it('uploads a lot in parts as large as they may be, and another device downloads it', async () => {
  const one = await addDevice({
    fill(store) {
      fillWith(150, fullRecipe)(store);
      // Short lines have more objects and arrays than text.
      fillWith(100, (title) =>
        recipe({
          title,
          ingredients: Array.from({ length: 40 }, () => ({
            quantity: 1,
            unit: null,
            ingredientName: 'x',
            note: '',
            scalable: true,
          })),
        }),
      )(store);
    },
  });
  await untilEqual(one);
  expect(one.closeCodes).toEqual([]);
  const parts = partsOf(one);
  expect(parts.length).toBeGreaterThan(2);
  expect(Math.max(...parts)).toBeGreaterThan(PART_FILL * 0.97);
  expect(Math.max(...parts)).toBeLessThanOrEqual(PART_FILL);

  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  expect(two.store.getTables()).toEqual(one.store.getTables());
  expect(two.closeCodes).toEqual([]);
});

it('uploads in parts what a long time offline left, after the room refuses all of it', async () => {
  const one = await addDevice({ fill: fillWith(3, fullRecipe) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  two.close();
  two.sent.length = 0;
  fillWith(300, fullRecipe)(two.store);
  fillWith(2, fullRecipe)(one.store);
  await two.open();
  await untilEqual(one, two);
  expect(two.closeCodes).toEqual([CLOSE.message_too_large]);
  const [refused = 0, ...parts] = partsOf(two);
  expect(refused).toBeGreaterThan(1);
  expect(parts.length).toBeGreaterThan(2);
  expect(Math.max(...parts)).toBeLessThanOrEqual(PART_FILL);
  expect(one.store.getRowIds('recipes')).toHaveLength(305);
});
