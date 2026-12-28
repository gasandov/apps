import { SYNC_CODE_ALPHABET, SYNC_CODE_LENGTH } from '@apps/shared';

const TOKEN_BYTES = 32;

const TOKEN = new RegExp(`^[0-9a-f]{${TOKEN_BYTES * 2}}$`);

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A new sync code without separators. 256 is a multiple of 32, so every symbol is equally likely. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SYNC_CODE_LENGTH));
  return Array.from(bytes, (byte) =>
    SYNC_CODE_ALPHABET.charAt(byte % SYNC_CODE_ALPHABET.length),
  ).join('');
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
