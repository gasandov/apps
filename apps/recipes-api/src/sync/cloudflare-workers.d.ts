// Minimal shapes of the Workers runtime types that TinyBase's server and `space.ts` use.
// The full @cloudflare/workers-types package clashes with the Node types the tests need.
declare module 'cloudflare:workers' {
  export interface WorkerSocket {
    serializeAttachment(value: unknown): void;
    deserializeAttachment(): unknown;
    close(code: number, reason: string): void;
  }

  export interface RoomContext {
    readonly storage: { readonly sql: unknown };
    getWebSockets(tag?: string): WorkerSocket[];
  }

  export abstract class DurableObject<Env = unknown> {
    protected readonly ctx: RoomContext;
    protected readonly env: Env;
    // Optional in the runtime; declared as present because TinyBase's server implements them.
    fetch(request: Request): Response | Promise<Response>;
    webSocketMessage(socket: WorkerSocket, message: ArrayBuffer | string): void;
  }
}
