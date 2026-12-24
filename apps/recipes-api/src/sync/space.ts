import { createMergeableStore } from 'tinybase';
import { createDurableObjectSqlStoragePersister } from 'tinybase/persisters/persister-durable-object-sql-storage';
import { WsServerDurableObject } from 'tinybase/synchronizers/synchronizer-ws-server-durable-object';
import { shouldClose, TOKEN_HASH_HEADER, type CloseFilter } from './connections';

/** Close code for "this device no longer has access". */
const CLOSE_REVOKED = 4001;

interface Attachment {
  readonly tokenHash: string;
}

function readAttachment(value: unknown): Attachment | undefined {
  return typeof value === 'object' &&
    value !== null &&
    'tokenHash' in value &&
    typeof value.tokenHash === 'string'
    ? { tokenHash: value.tokenHash }
    : undefined;
}

/**
 * One room per sync space (docs/decisions/0009 and 0024). The Worker has already checked the
 * ticket and picked the room, so this class only keeps the data and knows which token each
 * socket was opened with, to close it when the device is revoked.
 */
export class SyncSpace extends WsServerDurableObject {
  createPersister() {
    return createDurableObjectSqlStoragePersister(createMergeableStore(), this.ctx.storage.sql);
  }

  async fetch(request: Request): Promise<Response> {
    const response = await super.fetch?.(request);
    if (!response) return new Response('Sync server unavailable', { status: 500 });
    const tokenHash = request.headers.get(TOKEN_HASH_HEADER);
    const clientId = request.headers.get('sec-websocket-key');
    if (response.status === 101 && tokenHash && clientId) {
      for (const socket of this.ctx.getWebSockets(clientId)) {
        socket.serializeAttachment({ tokenHash });
      }
    }
    return response;
  }

  /** Called by the Worker (RPC) when a device is revoked or the code is replaced. */
  closeConnections(filter: CloseFilter): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = readAttachment(socket.deserializeAttachment());
      if (shouldClose(attachment?.tokenHash, filter)) socket.close(CLOSE_REVOKED, 'revoked');
    }
  }
}
