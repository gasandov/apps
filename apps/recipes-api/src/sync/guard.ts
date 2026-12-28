import { createMiddleware } from 'hono/factory';
import { limitFromText } from '../guard/limits';
import { checkCaller, countAll, type GuardBindings } from '../guard/middleware';

export type SyncAction = 'create' | 'join';

export interface SyncLimitBindings {
  readonly SYNC_CREATE_DEVICE_LIMIT?: string;
  readonly SYNC_CREATE_IP_LIMIT?: string;
  readonly SYNC_JOIN_DEVICE_LIMIT?: string;
  readonly SYNC_JOIN_IP_LIMIT?: string;
}

/** Daily limits (owner's choice, 2026-12-24). Looser per IP: homes and mobile networks share one. */
function dailyLimits(action: SyncAction, env: SyncLimitBindings) {
  return action === 'create'
    ? {
        device: limitFromText(env.SYNC_CREATE_DEVICE_LIMIT, 3),
        ip: limitFromText(env.SYNC_CREATE_IP_LIMIT, 20),
      }
    : {
        device: limitFromText(env.SYNC_JOIN_DEVICE_LIMIT, 10),
        ip: limitFromText(env.SYNC_JOIN_IP_LIMIT, 50),
      };
}

/**
 * The counter name for an IP address. One IPv6 customer usually gets a whole /64 network, so
 * those count together; otherwise changing address would reset the limit.
 */
export function ipCounterName(ip: string | undefined): string {
  if (!ip) return 'ip:unknown';
  if (!ip.includes(':')) return `ip:${ip}`;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const start = head === '' ? [] : head.split(':');
  const end = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - start.length - end.length);
  const groups = [...start, ...Array.from({ length: zeros }, () => '0'), ...end];
  const network = groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, ''));
  return `ip:${network.join(':')}::/64`;
}

/**
 * Guard for the routes open to anyone: device ID, Turnstile, then the daily limits per device and
 * per IP. A request refused by one limit does not use up the other. Hands the route `deviceId`.
 */
export function syncGuard(action: SyncAction, fetcher: typeof fetch = fetch) {
  return createMiddleware<{
    Bindings: GuardBindings & SyncLimitBindings;
    Variables: { deviceId: string };
  }>(async (c, next) => {
    const caller = await checkCaller(c.req, c.env.TURNSTILE_SECRET, fetcher);
    if ('error' in caller) return c.json({ error: caller.error }, caller.status);

    const limits = dailyLimits(action, c.env);
    const feature = action === 'create' ? 'sync_create' : 'sync_join';
    const network = ipCounterName(caller.ip);
    const answer = await countAll(c.env.DEVICE_COUNTER, feature, [
      { name: network, limit: limits.ip, peek: true },
      { name: caller.deviceId, limit: limits.device, peek: false },
      { name: network, limit: limits.ip, peek: false },
    ]);
    if (answer === 'counter_unavailable') return c.json({ error: answer }, 503);
    if (answer === 'daily_limit') return c.json({ error: answer, remaining: 0 }, 429);
    // UUIDs ignore case; one form keeps a device from counting as two in a space.
    c.set('deviceId', caller.deviceId.toLowerCase());
    return next();
  });
}
