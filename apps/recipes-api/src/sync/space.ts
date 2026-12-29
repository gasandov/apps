import { SYNC_PING } from '@apps/shared';
import type { RoomContext, RoomSocket } from 'cloudflare:workers';
import { createMergeableStore, type CellOrUndefined, type ValueOrUndefined } from 'tinybase';
import { createCustomPersister, type Persists } from 'tinybase/persisters';
import { WsServerDurableObject } from 'tinybase/synchronizers/synchronizer-ws-server-durable-object';
import type { Bucket } from '../photos/bucket';
import { planAccessCheck, runAccessCheck } from './access-check';
import {
  accessFor,
  admit,
  type CLOSE,
  cutOff,
  cutOffLost,
  cutOffRevoked,
  hasTooMany,
  isLive,
  SYNC_DEVICE_HEADER,
  updateAttachment,
} from './connections';
import type { Database } from './database';
import { createReplyWaits, readStart, REPLY_MS } from './reply-waits';
import { isReadable, RoomLimitError } from './room-limits';
import { createRoomPhotos, mayFreePhotos, type RoomPhotos } from './room-photos';
import { BUCKETS, createRoomRecords, type RoomRecords } from './room-records';
import { createSpaceDeletion, type SpaceDeletion } from './space-deletion';
import { hasLoadableValues } from './stored-values';
import { countRows, createWriteBudget, type WriteBudget } from './write-budget';

interface SpaceEnv {
  readonly DB: Database;
  readonly PHOTOS: Bucket;
}

/** TinyBase's name for the room in its messages. */
const ROOM_ID = 'S';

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
  // Set by `createPersister`, which TinyBase calls from its constructor. `declare` keeps these lines
  // from setting them back to undefined afterwards.
  declare private records: RoomRecords;
  declare private budget: WriteBudget;

  private readonly waits = createReplyWaits();
  private readonly deletion: SpaceDeletion;
  private readonly photos: RoomPhotos;
  /** The connections that were already open when the room woke up, until it asked them. */
  private asleep: readonly RoomSocket[];

  constructor(ctx: RoomContext, env: SpaceEnv) {
    // TinyBase sends each change to every listed socket in one loop, and sending to a closed one
    // throws. The runtime lists a closed socket until the other side answers, so without this one
    // client that never does would stop the others from syncing.
    const listAll = ctx.getWebSockets.bind(ctx);
    ctx.getWebSockets = (tag) => listAll(tag).filter(isLive);
    super(ctx, env);
    this.asleep = ctx.getWebSockets();
    this.deletion = createSpaceDeletion(ctx.storage, env.DB, env.PHOTOS, () => {
      this.records.close();
      this.closeAll('space_deleted');
    });
    this.photos = createRoomPhotos({
      storage: ctx.storage,
      db: env.DB,
      bucket: env.PHOTOS,
      readStored: (read) => this.records.readStored(read),
      isSaved: () => this.records.isSaved(),
      isSpaceDeleted: () => this.deletion.hasStarted(),
    });
    // Answered by the runtime, without waking the room.
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(SYNC_PING.request, SYNC_PING.reply),
    );
  }

  getRequestTimeoutSeconds(): number {
    return REPLY_MS / 1000;
  }

  /**
   * TinyBase calls this before it passes on any message, in both directions. When the room starts, it
   * asks everyone (`toClientId` is empty) for changes it may have missed. New connections don't count
   * for that: they start by saying what they have, and may not be ready to answer yet. TinyBase asks
   * everyone again each time a pull fails, which would charge that failure to the other devices.
   */
  onMessage(fromClientId: string, toClientId: string, message: string): void {
    if (fromClientId === ROOM_ID && toClientId === '') {
      const asked = this.asleep.filter(isLive);
      this.asleep = [];
      this.waits.sending(message, asked);
    } else if (fromClientId === ROOM_ID) {
      this.waits.sending(message, this.ctx.getWebSockets(toClientId));
    } else if (toClientId === '' || toClientId === ROOM_ID) {
      const [sender] = this.ctx.getWebSockets(fromClientId);
      if (sender) this.waits.received(message, sender);
    }
  }

  createPersister() {
    const store = createMergeableStore();
    const onError = (error: unknown) => {
      console.error('Room storage failed, restarting the room', error);
      this.ctx.abort('Room storage failed');
    };
    this.budget = createWriteBudget(this.ctx.storage, this.env.DB);
    this.records = createRoomRecords(store, this.ctx.storage, this.budget, onError, (saved) => {
      if (mayFreePhotos(saved)) void this.photos.afterDeletion(this.getPathId());
    });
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
    // After the socket is listed: whichever starts first, the deletion sees the socket or this sees it.
    if (socket && (await this.deletion.hasStarted())) {
      cutOff(socket, 'space_deleted');
      // Without its alarm, and if nobody asks again, nothing else would end it.
      await this.deletion.keepAlarm().catch((error: unknown) => {
        console.error('Could not plan to go on with a deletion', error);
      });
      return response;
    }
    const syncDevice = request.headers.get(SYNC_DEVICE_HEADER) ?? '';
    if (socket && hasTooMany(syncDevice, this.ctx.getWebSockets())) {
      cutOffLost(syncDevice, this.ctx.getWebSockets(), (open) =>
        this.ctx.getWebSocketAutoResponseTimestamp(open),
      );
    }
    if (socket && hasTooMany(syncDevice, this.ctx.getWebSockets())) {
      // Closed after opening, because a browser can't see why a request to open one was refused.
      cutOff(socket, 'too_many');
      return response;
    }
    // The client gets its end of the socket only after this check.
    if (!socket || !(await admit(this.env.DB, spaceId, socket, this.ctx.getWebSockets()))) {
      return Response.json({ error: 'invalid_ticket' }, { status: 401 });
    }
    try {
      await planAccessCheck(this.alarms());
    } catch (error) {
      cutOff(socket, 'unchecked');
      throw error;
    }
    void this.photos.lookSometimes(spaceId);
    return response;
  }

  /** Closes the connections of devices that are no longer in the space. Called by the Worker. */
  closeRevoked(spaceId: string): Promise<void> {
    return cutOffRevoked(this.env.DB, spaceId, this.ctx.getWebSockets());
  }

  /** Deletes the space with everything in it, also in D1. Called by the Worker. */
  deleteSpace(spaceId: string): Promise<void> {
    return this.deletion.run(spaceId);
  }

  private closeAll(reason: keyof typeof CLOSE): void {
    this.ctx.getWebSockets().forEach((socket) => cutOff(socket, reason));
  }

  /**
   * The runtime calls this when a planned access check is due, or to go on with a deletion, and again
   * if it throws.
   */
  async alarm(info?: { readonly retryCount: number }): Promise<void> {
    if (await this.deletion.goOn()) return;
    const connections = {
      any: () => this.ctx.getWebSockets().length > 0,
      // The path of a room is its space ID (see `enterRoom`).
      closeRevoked: () => this.closeRevoked(this.getPathId()),
      closeAll: () => this.closeAll('unchecked'),
    };
    await runAccessCheck(this.alarms(), connections, info?.retryCount ?? 0);
    if (connections.any()) await this.photos.lookSometimes(this.getPathId());
  }

  /** The room's alarms. Each one planned is a written row, so it counts for the shared limit. */
  private alarms() {
    const { storage } = this.ctx;
    return {
      getAlarm: () => storage.getAlarm(),
      setAlarm: async (time: number) => {
        if (await this.deletion.hasStarted()) return; // It has its own alarm, or needs none.
        await storage.setAlarm(time);
        void countRows(this.env.DB, 1);
      },
    };
  }

  async webSocketMessage(socket: RoomSocket, message: ArrayBuffer | string): Promise<void> {
    // A client that ignores the close could go on sending.
    if (!isLive(socket)) return;
    updateAttachment(socket, { seenAt: Date.now() });
    if (typeof message === 'string' && !isReadable(message)) {
      cutOff(socket, 'message_too_large');
      return;
    }
    if (
      typeof message === 'string' &&
      !(readStart(message.slice(message.indexOf('\n') + 1)) && hasLoadableValues(message))
    ) {
      cutOff(socket, 'invalid');
      return;
    }
    // What waits to be saved never takes more than one row per bucket, so with this many left the
    // room can take any message. Everything else waits meanwhile, which keeps messages in order.
    if (this.budget.needsMore(BUCKETS)) {
      await this.ctx.blockConcurrencyWhile(() => this.budget.reserve());
      if (!isLive(socket)) return;
    }
    try {
      await super.webSocketMessage(socket, message);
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
