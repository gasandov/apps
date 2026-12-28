/** What can reach the network, as far as this needs to know it. */
type NetworkGlobals = { fetch: unknown; WebSocket: unknown };

/** The address without its query, which may have a ticket, nor a user or password. */
function nameOf(address: unknown): string {
  const text =
    typeof address === 'object' && address !== null && 'url' in address
      ? address.url // A `Request`.
      : address;
  return String(text)
    .replace(/[?#].*$/s, '')
    .replace(/\/\/[^/]*@/, '//');
}

/**
 * Test only: makes `fetch` and `WebSocket` fail, except for the addresses that `isAllowed` accepts.
 * Run it before anything is imported, as a module may take `fetch` at that moment. A test may still
 * put its own fake in their place. Not in `index.ts`, so that no app has it.
 */
export function blockNetwork(
  target: NetworkGlobals,
  isAllowed: (name: string) => boolean = () => false,
): void {
  const { fetch: realFetch, WebSocket: RealSocket } = target;
  const check = (kind: string, address: unknown) => {
    const name = nameOf(address);
    if (!isAllowed(name)) {
      throw new Error(`Tests can't use the network: ${kind} ${name}. Give the code a fake one.`);
    }
  };
  target.fetch = async (...args: unknown[]): Promise<unknown> => {
    check('fetch', args[0]);
    return typeof realFetch === 'function' ? Reflect.apply(realFetch, target, args) : undefined;
  };
  if (typeof RealSocket === 'function') {
    target.WebSocket = new Proxy(RealSocket, {
      construct(Socket, args: unknown[], newTarget) {
        check('WebSocket', args[0]);
        return Reflect.construct(Socket, args, newTarget);
      },
    });
  }
}
