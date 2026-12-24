// Pure helpers for sync codes and device tokens. Both are random, so a fast hash is enough (0024).

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
const CODE_BYTES = 16; // 128 bits
const GROUP = 5;

/** Encodes bytes as base32 text, 5 bits per character. */
export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** A new sync code with 128 random bits as plain text: the form that is hashed and stored. */
export function generatePlainSyncCode(
  random: (length: number) => Uint8Array = randomBytes,
): string {
  return encodeBase32(random(CODE_BYTES));
}

/** The plain code in groups for people, e.g. "7K2QF-9XM3D-…". */
export function formatSyncCode(plain: string): string {
  return (plain.match(new RegExp(`.{1,${GROUP}}`, 'g')) ?? []).join('-');
}

const CODE_LENGTH = Math.ceil((CODE_BYTES * 8) / 5);

/**
 * Turns what a person typed into the plain code: upper case, no spaces or dashes, and the
 * look-alike letters Crockford treats as the same (O as 0, I and L as 1).
 * Returns null when it cannot be a code, so no hash or lookup is wasted on it.
 */
export function normalizeSyncCode(input: string): string | null {
  const text = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return text.length === CODE_LENGTH && [...text].every((ch) => ALPHABET.includes(ch))
    ? text
    : null;
}

/** A new device token: 256 random bits as URL-safe text. */
export function generateDeviceToken(random: (length: number) => Uint8Array = randomBytes): string {
  return btoa(String.fromCharCode(...random(32)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** SHA-256 as hex. The server stores this, never the code or the token itself. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}
