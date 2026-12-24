/** A ticket is valid for this long after it is issued. */
export const TICKET_TTL_MS = 30_000;

/** A random single-use ticket: 128 bits as hex. Only its hash is stored. */
export function generateTicket(
  random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes),
): string {
  return Array.from(random(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

/** Whether `ticket` looks like something generateTicket makes (checked before touching the database). */
export function isTicket(ticket: string | undefined): ticket is string {
  return ticket !== undefined && /^[0-9a-f]{32}$/.test(ticket);
}

export function ticketExpiry(now: number): number {
  return now + TICKET_TTL_MS;
}
