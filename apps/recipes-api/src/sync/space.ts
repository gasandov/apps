import type { RoomContext, RoomSocket } from 'cloudflare:workers';
import { createMergeableStore, type CellOrUndefined, type ValueOrUndefined } from 'tinybase';
import { createCustomPersister, type Persists } from 'tinybase/persisters';
import { WsServerDurableObject } from 'tinybase/synchronizers/synchronizer-ws-server-durable-object';
import { planAccessCheck, runAccessCheck } from './access-check';
import {
  accessFor,
  admit,
  cutOff,
  cutOffExtra,
  cutOffRevoked,
  isLive,
  SYNC_DEVICE_HEADER,
} from './connections';
import type { Database } from './database';
import { isReadable, RoomLimitError } from './room-limits';
import { createRoomRecords, type RoomRecords } from './room-records';

interface SpaceEnv {
  readonly DB: Database;
}

/** What TinyBase passes on from `authorize`. It types the context as anything. */
type Context = Readonly<Record<string, unknown>> | undefined;

/**
 * One room per sync space (decisions 0009 and 0024): keeps the space's data and passes changes
 * between its devices. The Worker has already checked the ticket and picked the room.
 *
 * Overriding `authorize` makes TinyBase pass every change through the room instead of from device
 * to device, so what the room refuses reaches nobody.
 */
export class SyncSpace extends WsServerDurableObject<SpaceEnv> {
  // Set by `createPersister`, which TinyBase calls from its constructor. `declare` keeps this line
  // from setting it back to undefined afterwards.
  declare private records: RoomRecords;

  constructor(ctx: RoomContext, env: SpaceEnv) {
    // TinyBase sends each change to every listed socket in one loop, and sending to a closed one
    // throws. The runtime lists a closed socket until the other side answers, so without this one
    // client that never does would stop the others from syncing.
    const listAll = ctx.getWebSockets.bind(ctx);
    ctx.getWebSockets = (tag) => listAll(tag).filter(isLive);
    super(ctx, env);
  }

  createPersister() {
    const store = createMergeableStore();
    const onError = (error: unknown) => {
      console.error('Room storage failed, restarting the room', error);
      this.ctx.abort('Room storage failed');
    };
    this.records = createRoomRecords(store, this.ctx.storage, onError);
    return createCustomPersister<undefined, Persists.MergeableStoreOnly>(
      store,
      async () => {
        this.records.load();
        return undefined;
      },
      // The records save themselves: TinyBase would only do it for values that changed.
      async () => {},
      () => undefined,
      () => {},
      onError,
      2, // Persists.MergeableStoreOnly, a const enum that can't be read at run time
    );
  }

  /** TinyBase keeps the reply with the connection. The device is checked after, in `fetch`. */
  authorize(_spaceId: string, request: Request) {
    const syncDevice = request.headers.get(SYNC_DEVICE_HEADER);
    const clientId = request.headers.get('Sec-WebSocket-Key');
    return syncDevice && clientId ? accessFor(syncDevice, clientId) : undefined;
  }

  canWriteCell(
    _spaceId: string,
    tableId: string,
    rowId: string,
    cellId: string,
    cell: CellOrUndefined,
    context: Context,
  ): boolean {
    return this.accept([tableId, rowId], cellId, cell, context);
  }

  canWriteValue(
    _spaceId: string,
    valueId: string,
    value: ValueOrUndefined,
    context: Context,
  ): boolean {
    return this.accept([], valueId, value, context);
  }

  /**
   * Cuts off the sender of a change that does not fit, and throws so that none of it is applied.
   * Returning false instead would make TinyBase undo the change on the device: people would lose it.
   */
  private accept(
    address: Parameters<RoomRecords['accept']>[0],
    id: string,
    value: CellOrUndefined,
    context: Context,
  ): true {
    try {
      this.records.accept(address, id, value);
      return true;
    } catch (error) {
      if (error instanceof RoomLimitError) {
        const [sender] = this.ctx.getWebSockets(String(context?.clientId));
        if (sender) cutOff(sender, error.reason);
      }
      throw error;
    }
  }

  async fetch(request: Request): Promise<Response> {
    const spaceId = new URL(request.url).pathname.slice(1);
    const response = await super.fetch(request);
    if (response.status !== 101) return response;
    // TinyBase tags each socket with this key and refuses a key that is already connected.
    const clientId = request.headers.get('Sec-WebSocket-Key') ?? '';
    const [socket] = this.ctx.getWebSockets(clientId);
    // The client gets its end of the socket only after this check.
    if (!socket || !(await admit(this.env.DB, spaceId, socket, this.ctx.getWebSockets()))) {
      return Response.json({ error: 'invalid_ticket' }, { status: 401 });
    }
    try {
      await planAccessCheck(this.ctx.storage);
    } catch (error) {
      cutOff(socket, 'unchecked');
      throw error;
    }
    cutOffExtra(request.headers.get(SYNC_DEVICE_HEADER) ?? '', this.ctx.getWebSockets());
    return response;
  }

  /** Closes the connections of devices that are no longer in the space. Called by the Worker. */
  closeRevoked(spaceId: string): Promise<void> {
    return cutOffRevoked(this.env.DB, spaceId, this.ctx.getWebSockets());
  }

  /** The runtime calls this when a planned access check is due, and again if it throws. */
  alarm(info?: { readonly retryCount: number }): Promise<void> {
    const connections = {
      any: () => this.ctx.getWebSockets().length > 0,
      // The path of a room is its space ID (see `enterRoom`).
      closeRevoked: () => this.closeRevoked(this.getPathId()),
      closeAll: () => this.ctx.getWebSockets().forEach((socket) => cutOff(socket, 'unchecked')),
    };
    return runAccessCheck(this.ctx.storage, connections, info?.retryCount ?? 0);
  }

  webSocketMessage(socket: RoomSocket, message: ArrayBuffer | string): void {
    // A client that ignores the close could go on sending.
    if (!isLive(socket)) return;
    if (typeof message === 'string' && !isReadable(message)) {
      cutOff(socket, 'message_too_large');
      return;
    }
    try {
      super.webSocketMessage(socket, message);
    } catch (error) {
      // `accept` has already dealt with it.
      if (!(error instanceof RoomLimitError)) throw error;
    }
  }

  /** TinyBase's error codes only: its messages can hold the space ID. */
  onIgnoredError(error: unknown): void {
    const code = error instanceof Error ? /^tinybase:\d+/.exec(error.message)?.[0] : undefined;
    console.warn('TinyBase ignored an error', code ?? 'of another kind');
  }
}
