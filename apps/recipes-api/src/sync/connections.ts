/** Header the Worker sets (after checking the ticket) so the room knows which device token a socket belongs to. */
export const TOKEN_HASH_HEADER = 'X-Sync-Token-Hash';

/** The room (Durable Object name) of a space. Always built from the server's own record, never from the request. */
export function roomName(spaceId: string): string {
  return `space:${spaceId}`;
}

/** Closes open sync connections when a device loses access. */
export interface SpaceConnections {
  /** Closes the connections opened with this device token. */
  closeDevice(spaceId: string, tokenHash: string): Promise<void>;
  /** Closes every connection of the space except those opened with this token. */
  closeOthers(spaceId: string, keepTokenHash: string): Promise<void>;
}

// The slice of the Durable Object namespace we use, so the Worker types package is not needed here.
export interface SpaceRoom {
  fetch(request: Request): Promise<Response>;
  closeConnections(filter: CloseFilter): Promise<void>;
}

export interface SpaceNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): SpaceRoom;
}

export interface CloseFilter {
  readonly only?: string;
  readonly except?: string;
}

export function roomOf(namespace: SpaceNamespace, spaceId: string): SpaceRoom {
  return namespace.get(namespace.idFromName(roomName(spaceId)));
}

export function createSpaceConnections(namespace: SpaceNamespace): SpaceConnections {
  return {
    closeDevice: (spaceId, tokenHash) =>
      roomOf(namespace, spaceId).closeConnections({ only: tokenHash }),
    closeOthers: (spaceId, keepTokenHash) =>
      roomOf(namespace, spaceId).closeConnections({ except: keepTokenHash }),
  };
}

/** Whether a connection opened with `connectionToken` must be closed. */
export function shouldClose(connectionToken: string | undefined, { only, except }: CloseFilter) {
  if (only !== undefined) return connectionToken === only;
  if (except !== undefined) return connectionToken !== except;
  return false;
}
