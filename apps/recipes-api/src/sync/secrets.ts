import { isToken, SYNC_CODE_ALPHABET, SYNC_CODE_LENGTH } from '@apps/shared';

export { hashSecret, isToken, newToken } from '@apps/shared';

/** A new sync code without separators. 256 is a multiple of 32, so every symbol is equally likely. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SYNC_CODE_LENGTH));
  return Array.from(bytes, (byte) =>
    SYNC_CODE_ALPHABET.charAt(byte % SYNC_CODE_ALPHABET.length),
  ).join('');
}

/** The device token in an `Authorization: Bearer <token>` header, if it is well formed. */
export function tokenFromHeader(header: string | undefined): string | undefined {
  const token = header?.match(/^Bearer (\S+)$/i)?.[1];
  return isToken(token) ? token : undefined;
}
