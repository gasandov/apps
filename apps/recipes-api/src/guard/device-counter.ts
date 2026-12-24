import { consume, dayKey, remainingToday, type DayCount } from './limits';
import { parseConsumeBody } from './parse';

// Minimal shapes of the Workers runtime types we use (the project has no workers-types package).
interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}
interface DurableState {
  readonly storage: Storage;
}

/** One instance per device ID or network address: holds its daily counters, one writer at a time. */
export class DeviceCounter {
  private readonly state: DurableState;

  constructor(state: DurableState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const body = parseConsumeBody(await request.json());
    if (!body) return Response.json({ error: 'bad_request' }, { status: 400 });
    const { feature, limit, peek } = body;
    const previous = await this.state.storage.get<DayCount>(feature);
    const today = dayKey(new Date());
    if (peek) {
      // A peek only reads: it says how many are left without using one up.
      return Response.json({ allowed: true, remaining: remainingToday(previous, today, limit) });
    }
    const result = consume(previous, today, limit);
    await this.state.storage.put(feature, result.state);
    return Response.json({ allowed: result.allowed, remaining: result.remaining });
  }
}
