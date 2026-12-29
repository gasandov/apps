/**
 * A small in-memory IndexedDB for tests: only what `lib/indexed-db.web.ts`
 * uses, plus ways to make it fail. Transactions run one at a time and in order,
 * and a write is all or nothing, as in a browser.
 */
type Records = Map<IDBValidKey, unknown>;
type Handler = (() => void) | null;

const later = (action: () => void) => void setImmediate(action);

class FakeRequest {
  result: unknown;
  error: DOMException | null = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onupgradeneeded: Handler = null;
}

class FakeTransaction {
  error: DOMException | null = null;
  oncomplete: Handler = null;
  onabort: Handler = null;
  private state: 'waiting' | 'ended' = 'waiting';
  private readonly requests: (() => void)[] = [];
  private records: Records = new Map();

  constructor(
    private readonly fake: FakeIndexedDb,
    private readonly stored: { records: Records },
    readonly mode: IDBTransactionMode,
  ) {}

  private request(work: () => unknown): FakeRequest {
    const request = new FakeRequest();
    this.requests.push(() => {
      request.result = work();
      request.onsuccess?.();
    });
    return request;
  }

  objectStore() {
    return {
      transaction: this,
      get: (key: IDBValidKey) => this.request(() => this.records.get(key)),
      put: (value: unknown, key: IDBValidKey) => this.request(() => this.records.set(key, value)),
      delete: (key: IDBValidKey) => this.request(() => this.records.delete(key)),
      count: (key: IDBValidKey) => this.request(() => (this.records.has(key) ? 1 : 0)),
      getAllKeys: () => this.request(() => [...this.records.keys()]),
    };
  }

  /** Runs every request, then keeps the changes, unless it was cancelled before. */
  run(done: () => void) {
    if (this.state === 'ended') {
      done();
      return;
    }
    this.records = new Map(this.stored.records);
    const step = () => {
      const next = this.requests.shift();
      if (this.state === 'ended') {
        done();
      } else if (next !== undefined) {
        next();
        later(step);
      } else if (this.mode === 'readwrite' && this.fake.diskFull) {
        this.end('QuotaExceededError');
        done();
      } else {
        this.state = 'ended';
        if (this.mode === 'readwrite') {
          this.stored.records = this.records;
          this.fake.writes++;
        }
        this.oncomplete?.();
        done();
      }
    };
    later(step);
  }

  end(errorName?: string) {
    this.state = 'ended';
    this.error = errorName === undefined ? null : new DOMException('Test failure', errorName);
    this.onabort?.();
  }

  abort() {
    if (this.state === 'ended') {
      throw new DOMException('It has ended.', 'InvalidStateError');
    }
    if (!this.fake.ignoresAbort) {
      this.end();
    }
  }
}

class FakeConnection {
  onclose: Handler = null;
  onversionchange: Handler = null;
  closed = false;

  constructor(
    private readonly fake: FakeIndexedDb,
    private readonly stored: { records: Records },
  ) {}

  createObjectStore() {}

  transaction(_store: string, mode: IDBTransactionMode) {
    if (this.closed) {
      throw new DOMException('The connection is closed.', 'InvalidStateError');
    }
    if (this.fake.failingStarts > 0) {
      this.fake.failingStarts--;
      throw new DOMException('Connection lost.', 'UnknownError');
    }
    const transaction = new FakeTransaction(this.fake, this.stored, mode);
    this.fake.schedule(transaction);
    return transaction;
  }

  close() {
    this.closed = true;
  }
}

export class FakeIndexedDb {
  /** How many of the next transactions fail to start, as when the browser drops a connection. */
  failingStarts = 0;
  /** Every write fails when it ends, as with a full disk. */
  diskFull = false;
  /** Opening fails with an error of this name. */
  openError: string | undefined;
  /** Opening never answers, until `release`. */
  stuckOpen = false;
  /** Writes never answer, until `release`. */
  stuckWrites = false;
  /** Cancelling a write does nothing: it may still happen later. */
  ignoresAbort = false;
  /** How many writes were kept. */
  writes = 0;
  readonly connections: FakeConnection[] = [];

  private readonly databases = new Map<string, { records: Records }>();
  private held: (() => void)[] = [];
  private readonly queue: FakeTransaction[] = [];
  private running = false;

  open(name: string): FakeRequest {
    const request = new FakeRequest();
    const answer = () => {
      if (this.openError !== undefined) {
        request.error = new DOMException('Test failure', this.openError);
        request.onerror?.();
        return;
      }
      const isNew = !this.databases.has(name);
      const connection = new FakeConnection(this, this.stored(name));
      this.connections.push(connection);
      request.result = connection;
      if (isNew) {
        request.onupgradeneeded?.();
      }
      request.onsuccess?.();
    };
    if (this.stuckOpen) {
      this.held.push(answer);
    } else {
      later(answer);
    }
    return request;
  }

  /** The saved records, to read or change behind the app's back. */
  records(name: string): Records {
    return this.stored(name).records;
  }

  /** Lets everything that got stuck go on. */
  release() {
    this.stuckOpen = false;
    this.stuckWrites = false;
    const held = this.held;
    this.held = [];
    held.forEach((action) => action());
  }

  schedule(transaction: FakeTransaction) {
    const enqueue = () => {
      this.queue.push(transaction);
      this.runNext();
    };
    if (this.stuckWrites && transaction.mode === 'readwrite') {
      this.held.push(enqueue);
    } else {
      enqueue();
    }
  }

  private stored(name: string): { records: Records } {
    const stored = this.databases.get(name) ?? { records: new Map() };
    this.databases.set(name, stored);
    return stored;
  }

  private runNext() {
    const next = this.running ? undefined : this.queue.shift();
    if (next !== undefined) {
      this.running = true;
      next.run(() => {
        this.running = false;
        this.runNext();
      });
    }
  }
}

/** Sets browser globals for a test. Returns a way to put them back. */
export function installGlobals(globals: Readonly<Record<string, unknown>>): () => void {
  const before = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  return () => {
    for (const [name, descriptor] of before) {
      if (descriptor === undefined) {
        Reflect.deleteProperty(globalThis, name);
      } else {
        Object.defineProperty(globalThis, name, descriptor);
      }
    }
  };
}

/** Waits until everything that can go on has done so. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 200; turn++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}
