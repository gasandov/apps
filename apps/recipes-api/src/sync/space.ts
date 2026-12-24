import type { RoomContext, RoomSocket } from 'cloudflare:workers';
import { createMergeableStore } from 'tinybase';
import { WsServerDurableObject } from 'tinybase/synchronizers/synchronizer-ws-server-durable-object';
import { planAccessCheck, runAccessCheck } from './access-check';
import { admit, cutOff, cutOffRevoked, isLive, SYNC_DEVICE_HEADER } from './connections';
import type { Database } from './database';
import { createRoomPersister } from './room-persister';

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
    // throws. The runtime lists a closed socket until the other side answers, so without this one
    // client that never does would stop the others from syncing.
    const listAll = ctx.getWebSockets.bind(ctx);
    ctx.getWebSockets = (tag) => listAll(tag).filter(isLive);
    super(ctx, env);
  }

  createPersister() {
    return createRoomPersister(createMergeableStore(), this.ctx.storage, (error) => {
      console.error('Room storage failed, restarting the room', error);
      this.ctx.abort('Room storage failed');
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
    if (!admitted) return Response.json({ error: 'invalid_ticket' }, { status: 401 });
    try {
      await planAccessCheck(this.ctx.storage);
    } catch (error) {
      cutOff(socket);
      throw error;
    }
    return response;
  }

  /** Closes the connections of devices that are no longer in the space. Called by the Worker. */
  closeRevoked(spaceId: string): Promise<void> {
    return cutOffRevoked(this.env.DB, spaceId, this.ctx.getWebSockets());
  }

  /** The runtime calls this when a planned access check is due. */
  alarm(): Promise<void> {
    return runAccessCheck(
      this.ctx.storage,
      () => this.ctx.getWebSockets().length > 0,
      // The path of a room is its space ID (see `enterRoom`).
      () => this.closeRevoked(this.getPathId()),
    );
  }

  /** A client that ignores the close could go on sending, so its messages are dropped. */
  webSocketMessage(socket: RoomSocket, message: ArrayBuffer | string): void {
    if (isLive(socket)) super.webSocketMessage(socket, message);
  }
}
