/** What the sync routes need from storage. D1 implements it; tests use a fake. */
export interface SyncStore {
  /** Creates a space with its first code and its first device. */
  createSpace(input: NewSpace): Promise<void>;
  /** The space a code leads to, or undefined. */
  findSpaceByCodeHash(codeHash: string): Promise<string | undefined>;
  /** The space of a device token that is not revoked, or undefined. */
  findSpaceByTokenHash(tokenHash: string): Promise<DeviceAccess | undefined>;
  /** Adds a device. An older token of the same device in the same space is revoked. */
  addDevice(device: NewDevice): Promise<void>;
  /** Replaces the space's code and revokes every device except the caller's. */
  replaceCode(spaceId: string, newCodeHash: string, keepTokenHash: string): Promise<void>;
  /** Revokes one device token. */
  revokeDevice(tokenHash: string): Promise<void>;
  /** Saves a single-use ticket for a device token. Expired tickets are cleared. */
  createTicket(ticket: NewTicket, now: number): Promise<void>;
  /** Uses a ticket up: returns who it was issued to, or undefined when unknown, used or expired. */
  consumeTicket(ticketHash: string, now: number): Promise<TicketOwner | undefined>;
  /** Counts one hit in a time window and returns how many there are now, this one included. */
  countHit(key: string, windowStart: number): Promise<number>;
}

export interface NewDevice {
  readonly spaceId: string;
  readonly deviceId: string;
  readonly tokenHash: string;
}

export interface NewSpace extends NewDevice {
  readonly codeHash: string;
}

export interface NewTicket {
  readonly ticketHash: string;
  readonly spaceId: string;
  readonly tokenHash: string;
  readonly expiresAt: number;
}

export interface TicketOwner {
  readonly spaceId: string;
  readonly tokenHash: string;
}

export interface DeviceAccess {
  readonly spaceId: string;
  readonly deviceId: string;
}

// The slice of the D1 API we use, so the Worker types package is not needed here.
interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readString(row: unknown, key: string): string | undefined {
  if (!isRecord(row)) return undefined;
  const value = row[key];
  return typeof value === 'string' ? value : undefined;
}

export function createD1SyncStore(db: D1Like, now: () => number = Date.now): SyncStore {
  const insertDevice = ({ spaceId, deviceId, tokenHash }: NewDevice) => [
    db
      .prepare(
        'UPDATE devices SET revoked_at = ? WHERE space_id = ? AND device_id = ? AND revoked_at IS NULL',
      )
      .bind(now(), spaceId, deviceId),
    db
      .prepare(
        'INSERT INTO devices (token_hash, space_id, device_id, created_at) VALUES (?, ?, ?, ?)',
      )
      .bind(tokenHash, spaceId, deviceId, now()),
  ];

  return {
    async createSpace({ codeHash, ...device }) {
      await db.batch([
        db.prepare('INSERT INTO spaces (id, created_at) VALUES (?, ?)').bind(device.spaceId, now()),
        db
          .prepare('INSERT INTO space_codes (code_hash, space_id, created_at) VALUES (?, ?, ?)')
          .bind(codeHash, device.spaceId, now()),
        ...insertDevice(device),
      ]);
    },

    async findSpaceByCodeHash(codeHash) {
      const row = await db
        .prepare('SELECT space_id FROM space_codes WHERE code_hash = ?')
        .bind(codeHash)
        .first();
      return readString(row, 'space_id');
    },

    async findSpaceByTokenHash(tokenHash) {
      const row = await db
        .prepare(
          'SELECT space_id, device_id FROM devices WHERE token_hash = ? AND revoked_at IS NULL',
        )
        .bind(tokenHash)
        .first();
      const spaceId = readString(row, 'space_id');
      const deviceId = readString(row, 'device_id');
      return spaceId !== undefined && deviceId !== undefined ? { spaceId, deviceId } : undefined;
    },

    async addDevice(device) {
      await db.batch(insertDevice(device));
    },

    async replaceCode(spaceId, newCodeHash, keepTokenHash) {
      await db.batch([
        db.prepare('DELETE FROM space_codes WHERE space_id = ?').bind(spaceId),
        db
          .prepare('INSERT INTO space_codes (code_hash, space_id, created_at) VALUES (?, ?, ?)')
          .bind(newCodeHash, spaceId, now()),
        db
          .prepare(
            'UPDATE devices SET revoked_at = ? WHERE space_id = ? AND token_hash != ? AND revoked_at IS NULL',
          )
          .bind(now(), spaceId, keepTokenHash),
      ]);
    },

    async revokeDevice(tokenHash) {
      await db
        .prepare('UPDATE devices SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
        .bind(now(), tokenHash)
        .run();
    },

    async createTicket({ ticketHash, spaceId, tokenHash, expiresAt }, now) {
      await db.batch([
        db.prepare('DELETE FROM sync_tickets WHERE expires_at <= ?').bind(now),
        db
          .prepare(
            'INSERT INTO sync_tickets (ticket_hash, space_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
          )
          .bind(ticketHash, spaceId, tokenHash, expiresAt),
      ]);
    },

    async consumeTicket(ticketHash, now) {
      // One statement deletes and returns the row, so two sockets can't use the same ticket.
      const row = await db
        .prepare(
          'DELETE FROM sync_tickets WHERE ticket_hash = ? AND expires_at > ? RETURNING space_id, token_hash',
        )
        .bind(ticketHash, now)
        .first();
      const spaceId = readString(row, 'space_id');
      const tokenHash = readString(row, 'token_hash');
      return spaceId !== undefined && tokenHash !== undefined ? { spaceId, tokenHash } : undefined;
    },

    async countHit(key, windowStart) {
      // Old windows are no longer needed; clearing them here keeps the table small.
      await db.prepare('DELETE FROM rate_hits WHERE window_start < ?').bind(windowStart).run();
      const row = await db
        .prepare(
          'INSERT INTO rate_hits (key, window_start, hits) VALUES (?, ?, 1) ' +
            'ON CONFLICT (key, window_start) DO UPDATE SET hits = hits + 1 RETURNING hits',
        )
        .bind(key, windowStart)
        .first();
      const hits = isRecord(row) ? row.hits : undefined;
      return typeof hits === 'number' ? hits : Number.POSITIVE_INFINITY;
    },
  };
}
