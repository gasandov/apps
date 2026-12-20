import { Hono } from 'hono';
import { parseLimit } from '../guard/limits';
import { parseConsumeReply } from '../guard/parse';
import { DEVICE_ID_HEADER, isDeviceId, type GuardBindings } from '../guard/middleware';

/**
 * GET /chef/usage: how many CHEF requests this device has left today.
 * It only reads the counter and never calls the AI, so it needs no Turnstile token.
 */
export function createUsageRoutes() {
  const routes = new Hono<{ Bindings: GuardBindings }>();

  routes.get('/usage', async (c) => {
    const deviceId = c.req.header(DEVICE_ID_HEADER);
    if (!isDeviceId(deviceId)) return c.json({ error: 'invalid_device_id' }, 400);

    const limit = parseLimit(c.env.CHEF_DAILY_LIMIT, 'chef');
    const counter = c.env.DEVICE_COUNTER.get(c.env.DEVICE_COUNTER.idFromName(deviceId));
    const res = await counter.fetch(
      new Request('https://counter/consume', {
        method: 'POST',
        body: JSON.stringify({ feature: 'chef', limit, peek: true }),
      }),
    );
    const reply = parseConsumeReply(await res.json());
    if (!reply) return c.json({ error: 'counter_unavailable' }, 503);
    return c.json({ remaining: reply.remaining, limit });
  });

  return routes;
}
