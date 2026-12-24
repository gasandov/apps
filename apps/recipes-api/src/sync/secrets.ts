/** Crockford base32: no I, L, O or U, so a code is hard to misread. 32 symbols = 5 bits each. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 28 symbols × 5 bits = 140 random bits (decision 0024 asks for at least 128). */
const CODE_LENGTH = 28;
const GROUP_LENGTH = 4;
const TOKEN_BYTES = 32;

const CODE = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);
const TOKEN = new RegExp(`^[0-9a-f]{${TOKEN_BYTES * 2}}$`);

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A new sync code without separators. 256 is a multiple of 32, so every symbol is equally likely. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (byte) => ALPHABET.charAt(byte % ALPHABET.length)).join('');
}

/** The code as people see it: "7K2M-9QXR-…". */
export function formatCode(code: string): string {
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
export function parseCode(text: string): string | undefined {
  const code = text
    .toUpperCase()
    .replace(/[\s\-–—]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return CODE.test(code) ? code : undefined;
}

/** A new device token or ticket: 256 random bits as hex. */
export function newToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

export function isToken(text: string | undefined): text is string {
  return text !== undefined && TOKEN.test(text);
}

/** The device token in an `Authorization: Bearer <token>` header, if it is well formed. */
export function tokenFromHeader(header: string | undefined): string | undefined {
  const token = header?.match(/^Bearer (\S+)$/i)?.[1];
  return isToken(token) ? token : undefined;
}

/** SHA-256 as hex. A fast hash is enough: codes and tokens are random, not chosen by people. */
export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return toHex(new Uint8Array(digest));
}
