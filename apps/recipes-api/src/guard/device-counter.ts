import { consume, dayKey, type DayCount } from './limits';
import { parseConsumeBody } from './parse';

// Minimal shapes of the Workers runtime types we use (the project has no workers-types package).
interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}
interface DurableState {
  readonly storage: Storage;
}

/** One instance per device ID: holds that device's daily counters, one writer at a time. */
export class DeviceCounter {
  private readonly state: DurableState;

  constructor(state: DurableState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const body = parseConsumeBody(await request.json());
    if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
    const { feature, limit } = body;
    const previous = await this.state.storage.get<DayCount>(feature);
    const result = consume(previous, dayKey(new Date()), limit);
    await this.state.storage.put(feature, result.state);
    return Response.json({ allowed: result.allowed, remaining: result.remaining });
  }
}
