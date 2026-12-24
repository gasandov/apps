/** TinyBase keeps objects and arrays as this character and their JSON text. */
export const MARK = '\uFFFD';

/** TinyBase's stand-in for "no value", in messages. */
const NOTHING = '\uFFFC';

/** Strings that TinyBase uses itself. It refuses to load a change that has one as a value. */
export function isReserved(value: unknown): boolean {
  return typeof value === 'string' && (value.startsWith(MARK) || value === NOTHING);
}

/** Whether a marked string is exactly what TinyBase makes of an object or array. */
function isEncoded(text: string): boolean {
  const json = text.slice(MARK.length);
  return (
    (json.startsWith('{') || json.startsWith('[')) && JSON.stringify(JSON.parse(json)) === json
  );
}

/**
 * Whether every marked string in a message can be stored and loaded again as it is. TinyBase takes
 * others from the network and passes them on, but can't load them: with them, a whole bucket would
 * be missing after a restart. Its own client only sends good ones.
 */
export function hasLoadableValues(message: string): boolean {
  if (!/\uFFFD|\\ufffd/i.test(message)) return true;
  try {
    JSON.parse(message.slice(message.indexOf('\n') + 1), (_key, value: unknown) => {
      if (typeof value === 'string' && value.startsWith(MARK) && !isEncoded(value)) {
        throw new Error('Not from TinyBase');
      }
      return value;
    });
    return true;
  } catch {
    return false;
  }
}
