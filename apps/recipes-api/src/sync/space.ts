import { createMergeableStore } from 'tinybase';
import { createDurableObjectSqlStoragePersister } from 'tinybase/persisters/persister-durable-object-sql-storage';
import { WsServerDurableObject } from 'tinybase/synchronizers/synchronizer-ws-server-durable-object';
import type { RoomContext, WorkerSocket } from 'cloudflare:workers';
import { admit, cutOffRevoked, deviceOf, isCutOff, SYNC_DEVICE_HEADER } from './connections';
import type { Database } from './database';

interface SpaceEnv {
  readonly DB: Database;
}

/**
 * One room per sync space (decisions 0009 and 0024): keeps the space's data and passes changes
 * between its devices. The Worker has already checked the ticket and picked the room.
 */
export class SyncSpace extends WsServerDurableObject<SpaceEnv> {
  constructor(ctx: RoomContext, env: SpaceEnv) {
    // TinyBase sends each change to every listed socket in one loop, and sending to a closed one
    // throws. Without this, a revoked client that never answers the close would stop the others
    // from syncing.
    const listAll = ctx.getWebSockets.bind(ctx);
    ctx.getWebSockets = (tag) => listAll(tag).filter((socket) => !isCutOff(socket));
    super(ctx, env);
  }

  createPersister() {
    // One SQL row per record. The default keeps the whole space in a single row, which has a size
    // limit and is rewritten on every change.
    return createDurableObjectSqlStoragePersister(createMergeableStore(), this.ctx.storage.sql, {
      mode: 'fragmented',
    });
  }

  async fetch(request: Request): Promise<Response> {
    const syncDevice = request.headers.get(SYNC_DEVICE_HEADER);
    const spaceId = new URL(request.url).pathname.slice(1);
    const response = await super.fetch(request);
    if (response.status !== 101) return response;
    // TinyBase tags each socket with this key and refuses a key that is already connected.
    const clientId = request.headers.get('Sec-WebSocket-Key') ?? '';
    const [socket] = this.ctx.getWebSockets(clientId);
    // The client gets its end of the socket only after this check.
    const admitted =
      socket &&
      syncDevice &&
      (await admit(this.env.DB, { syncDevice, spaceId }, socket, this.ctx.getWebSockets()));
    return admitted ? response : Response.json({ error: 'invalid_ticket' }, { status: 401 });
  }

  /** Closes the connections of devices that are no longer in the space. Called by the Worker. */
  closeRevoked(spaceId: string): Promise<void> {
    return cutOffRevoked(this.env.DB, spaceId, this.ctx.getWebSockets());
  }

  /** A revoked client that ignores the close could go on sending, so its messages are dropped. */
  webSocketMessage(socket: WorkerSocket, message: ArrayBuffer | string): void {
    if (deviceOf(socket) !== undefined) super.webSocketMessage(socket, message);
  }
}
