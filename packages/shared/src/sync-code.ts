/** Crockford base32: no I, L, O or U, so a code is hard to misread. 32 symbols = 5 bits each. */
export const SYNC_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 28 symbols × 5 bits = 140 random bits (decision 0024 asks for at least 128). */
export const SYNC_CODE_LENGTH = 28;
const GROUP_LENGTH = 4;

const CODE = new RegExp(`^[${SYNC_CODE_ALPHABET}]{${SYNC_CODE_LENGTH}}$`);

/** The code as people see it: "7K2M-9QXR-…". */
export function formatSyncCode(code: string): string {
  const groups: string[] = [];
  for (let start = 0; start < code.length; start += GROUP_LENGTH) {
    groups.push(code.slice(start, start + GROUP_LENGTH));
  }
  return groups.join('-');
}

/**
 * Reads a code typed by a person: ignores case, spaces and dashes, and accepts the
 * look-alikes O for 0 and I or L for 1. Undefined if it can't be a code.
 */
export function parseSyncCode(text: string): string | undefined {
  const code = text
    .toUpperCase()
    .replace(/[\s\-–—]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return CODE.test(code) ? code : undefined;
}
