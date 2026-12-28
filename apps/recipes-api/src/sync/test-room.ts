import './test-no-network'; // First, before the others can take `fetch`.
import { isRecord } from '@apps/shared';
import { Hono } from 'hono';
import { createApp } from '../app';
import { fakeGoogle } from '../google/test-google';
import type { SpaceRoom, SpaceRooms } from './connections';
import { createSyncRoutes, type SyncBindings } from './routes';
import { SyncSpace } from './space';
import { DELETION_KEY } from './space-deletion';

export { DeviceCounter } from '../guard/device-counter';

fakeGoogle(globalThis);

/** The Worker's own clock, for all that is started from now on. */
const realNow = Date.now;
let aheadMs = 0;
Date.now = () => realNow() + aheadMs;

/** Times that a room started, in any space: at first, and when it wakes up without its memory. */
let starts = 0;

/** Test only: the real room, which can also say what it has. */
export class TestRoom extends SyncSpace {
  // Set while the constructor of SyncSpace runs. `declare` keeps this line from clearing it.
  declare private persister: ReturnType<SyncSpace['createPersister']>;

  createPersister() {
    starts++;
    this.persister = super.createPersister();
    return this.persister;
  }

  /** The variable `REPLY_SECONDS` makes the room wait less. Move the clock too: it looks at both. */
  getRequestTimeoutSeconds(): number {
    const seconds = isRecord(this.env) ? this.env.REPLY_SECONDS : undefined;
    return typeof seconds === 'number' ? seconds : super.getRequestTimeoutSeconds();
  }

  /** What the room says it has when a device asks. */
  hashes(): string {
    return this.persister.getStore().getMergeableContentHashes().join(':');
  }

  /** All that the room stores: its tables with their rows, its keys and its alarm. */
  async stored(): Promise<string> {
    const { sql } = this.ctx.storage;
    const names = sql
      .exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'",
      )
      .toArray()
      .map(({ name }) => String(name));
    const tables = names.map((name) => [name, sql.exec(`SELECT * FROM ${name}`).toArray().length]);
    return JSON.stringify({
      tables: Object.fromEntries(tables),
      note: await this.ctx.storage.get(DELETION_KEY),
      alarm: await this.ctx.storage.getAlarm(),
    });
  }

  /** Runs the alarm as if it were due. */
  ring(): Promise<void> {
    return this.alarm();
  }
}

/** Says that every caller is a person, without asking Cloudflare. */
const passBotCheck: typeof fetch = async () => Response.json({ success: true });

interface TestEnv extends SyncBindings {
  readonly SYNC_SPACE: TestRooms;
}

interface TestRooms extends SpaceRooms {
  get(
    id: unknown,
  ): SpaceRoom & { hashes(): Promise<string>; stored(): Promise<string>; ring(): Promise<void> };
}

export default new Hono<{ Bindings: TestEnv }>()
  // The whole API, as its CORS also handles the reply that opens a socket.
  .route('/', createApp(createSyncRoutes(passBotCheck)))
  // Asked to the Worker, as a test that calls the room itself keeps it from going to sleep.
  .get('/test/hashes/:space', async (c) => {
    const { SYNC_SPACE } = c.env;
    return c.text(await SYNC_SPACE.get(SYNC_SPACE.idFromName(c.req.param('space'))).hashes());
  })
  .get('/test/stored/:space', async (c) => {
    const { SYNC_SPACE } = c.env;
    return c.text(await SYNC_SPACE.get(SYNC_SPACE.idFromName(c.req.param('space'))).stored());
  })
  .post('/test/ring/:space', async (c) => {
    const { SYNC_SPACE } = c.env;
    await SYNC_SPACE.get(SYNC_SPACE.idFromName(c.req.param('space'))).ring();
    return c.text('ok');
  })
  .get('/test/starts', (c) => c.text(String(starts)))
  // Moves this Worker's clock. The runtime's own, which dates automatic replies, stays the same.
  .post('/test/clock/:aheadMs', (c) => {
    aheadMs = Number(c.req.param('aheadMs'));
    return c.text('ok');
  });
