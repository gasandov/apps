/**
 * What a sync room reads in one message, checked before TinyBase parses it. A device with more to
 * send must do it in parts.
 */
export const SYNC_MESSAGE_LIMITS = {
  /** About 250 full recipes. TinyBase needs some 20 times that in memory to read it. */
  characters: 2_000_000,
  /**
   * Objects and arrays. A long message of nothing but `{}` needs far more memory than any real one,
   * enough to stop the room. Real ones have a time of 16 characters in each cell, so even the longest
   * stays well below this.
   */
  nested: 100_000,
} as const;

/** Counts opening brackets, also those inside text: close enough, and nothing is parsed. */
export function countNested(message: string): number {
  let count = 0;
  for (const bracket of ['[', '{']) {
    for (let at = message.indexOf(bracket); at !== -1; at = message.indexOf(bracket, at + 1))
      count++;
  }
  return count;
}
