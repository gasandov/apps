/** Any code that a browser lets a page use: `close(1007)`, as TinyBase does, throws and stays open. */
const CLOSED_BY_APP = 3000;
const OPEN = 1;
const CLOSED = 3;

type Listener = (event: Readonly<{ data?: unknown }>) => void;

type GateEvents = Readonly<{
  /** Anything arrived, answers to pings included. */
  onMessage: () => void;
  /** The other side closed, or the socket failed (no code). It doesn't end the gate. */
  onClose: (code?: number) => void;
}>;

export type SocketGate = Readonly<{
  /** What TinyBase gets as its socket. */
  socket: WebSocket;
  send: (message: string) => void;
  /** Closes the socket. From this instant nothing goes through, in either direction. */
  end: () => void;
}>;

/**
 * Stands between TinyBase and the socket, for three reasons:
 * - Once ended, TinyBase hears at once that it closed, so it drops everything it
 *   was waiting for. The socket's own event may take a minute without a network,
 *   and until then an old answer could still change the relay.
 * - An error event has the address with the ticket, and must reach nobody.
 * - TinyBase closes with codes that browsers refuse.
 */
export function createSocketGate(real: WebSocket, { onMessage, onClose }: GateEvents): SocketGate {
  const listeners = new Map<string, Set<Listener>>();
  let isOver = false;
  const tell = (type: string, event: Parameters<Listener>[0] = {}) =>
    [...(listeners.get(type) ?? [])].forEach((listener) => listener(event));

  const handleOpen = () => tell('open');
  const handleMessage = ({ data }: MessageEvent) => {
    onMessage();
    tell('message', { data });
  };
  const handleClose = ({ code }: CloseEvent) => onClose(code);
  const handleError = () => onClose();
  real.addEventListener('open', handleOpen);
  real.addEventListener('message', handleMessage);
  real.addEventListener('close', handleClose);
  real.addEventListener('error', handleError);

  /** The parts of a WebSocket that TinyBase's client uses. */
  const gated = {
    OPEN,
    get readyState() {
      return isOver ? CLOSED : real.readyState;
    },
    get bufferedAmount() {
      return real.bufferedAmount;
    },
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener);
    },
    send(message: string) {
      if (!isOver) {
        real.send(message);
      }
    },
    close() {
      if (!isOver) {
        onClose();
      }
    },
  };

  return {
    // An assertion, as nobody can write a whole WebSocket: TinyBase asks for one but uses only these.
    socket: gated as unknown as WebSocket,
    send: gated.send,
    end() {
      if (isOver) {
        return;
      }
      isOver = true;
      real.removeEventListener('open', handleOpen);
      real.removeEventListener('message', handleMessage);
      real.removeEventListener('close', handleClose);
      real.removeEventListener('error', handleError);
      try {
        real.close(CLOSED_BY_APP);
      } catch {
        // Nothing listens to it any more. The error is not logged: it may have the address.
      }
      tell('close');
      listeners.clear();
    },
  };
}
