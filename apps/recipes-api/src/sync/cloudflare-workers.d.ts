// Minimal shapes of the Workers runtime types that TinyBase's server and the sync room use.
// The full @cloudflare/workers-types package clashes with the Node types the tests need.
declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
  readonly request: string;
  readonly response: string;
}

declare module 'cloudflare:workers' {
  /** The variables and secrets, which can be read before any request. The bindings can't be used yet. */
  export const env: Readonly<Record<string, string | undefined>>;

  export interface RoomSocket {
    readonly readyState: number;
    serializeAttachment(value: unknown): void;
    deserializeAttachment(): unknown;
    close(code: number, reason: string): void;
  }

  export interface RoomStorage {
    readonly sql: {
      exec(
        query: string,
        ...values: (string | number)[]
      ): Iterable<Record<string, unknown>> & { toArray(): Record<string, unknown>[] };
    };
    /** Runs `action` in one transaction: if it throws, nothing it wrote is kept. */
    transactionSync<T>(action: () => T): T;
    getAlarm(): Promise<number | null>;
    setAlarm(time: number): Promise<void>;
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: string): Promise<void>;
    /** Deletes tables, keys and the alarm (since the compatibility date 2026-02-24), all or nothing. */
    deleteAll(): Promise<void>;
  }

  export interface RoomContext {
    readonly storage: RoomStorage;
    getWebSockets(tag?: string): RoomSocket[];
    /** Has the runtime answer messages with exactly the pair's request, without waking the object. */
    setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
    /** When the runtime last did that for a connection. */
    getWebSocketAutoResponseTimestamp(socket: RoomSocket): Date | null;
    /** Stops this object at once. The next request starts it again from its storage. */
    abort(reason: string): void;
    /** Holds back every other event of this object until `action` is done. */
    blockConcurrencyWhile<T>(action: () => Promise<T>): Promise<T>;
  }

  export abstract class DurableObject<Env = unknown> {
    protected readonly ctx: RoomContext;
    protected readonly env: Env;
    // Optional in the runtime; declared as present because TinyBase's server implements them.
    fetch(request: Request): Response | Promise<Response>;
    webSocketMessage(socket: RoomSocket, message: ArrayBuffer | string): void | Promise<void>;
  }
}
