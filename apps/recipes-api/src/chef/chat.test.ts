import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createChefRoutes, parseChatBody } from './chat';
import { ChefError, type ChefProvider, type ChefRequest } from './types';

const DEVICE = '123e4567-e89b-12d3-a456-426614174000';
const headers = {
  'X-Device-Id': DEVICE,
  'X-Turnstile-Token': 't',
  'Content-Type': 'application/json',
};

function setup(provider: ChefProvider | Error, allowed = true) {
  const seen: ChefRequest[] = [];
  const counter = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: async () => Response.json({ allowed, remaining: allowed ? 9 : 0 }) }),
  };
  const routes = createChefRoutes({
    fetcher: async () => Response.json({ success: true }),
    getProvider: () => {
      if (provider instanceof Error) throw provider;
      return {
        name: provider.name,
        generate: (request) => {
          seen.push(request);
          return provider.generate(request);
        },
      };
    },
  });
  const app = new Hono();
  app.route('/chef', routes);
  const post = (body: unknown) =>
    app.request(
      '/chef/chat',
      { method: 'POST', headers, body: JSON.stringify(body) },
      { DEVICE_COUNTER: counter, TURNSTILE_SECRET: 's' },
    );
  return { post, seen };
}

const ok: ChefProvider = { name: 'fake', generate: async () => 'Sal al gusto.' };
const question = { messages: [{ role: 'user', content: '¿Cuánta sal?' }] };

describe('parseChatBody', () => {
  it('accepts a conversation that ends with a user message', () => {
    expect(parseChatBody(question)).toEqual(question.messages);
  });

  it.each([
    ['not an object', 'hi'],
    ['no messages', { messages: [] }],
    ['last message from assistant', { messages: [{ role: 'assistant', content: 'hola' }] }],
    ['bad role', { messages: [{ role: 'system', content: 'x' }] }],
    ['empty text', { messages: [{ role: 'user', content: '   ' }] }],
    ['too long', { messages: [{ role: 'user', content: 'a'.repeat(2001) }] }],
  ])('rejects %s', (_name, body) => {
    expect(parseChatBody(body)).toBeNull();
  });
});

describe('POST /chef/chat', () => {
  it('returns the reply and sends the Spanish system prompt', async () => {
    const { post, seen } = setup(ok);
    const res = await post(question);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: 'Sal al gusto.' });
    expect(seen[0]?.system).toContain('español');
  });

  it('rejects a bad body with 400', async () => {
    const res = await setup(ok).post({ messages: [] });
    expect(res.status).toBe(400);
  });

  it('answers 429 when the daily limit is reached', async () => {
    const res = await setup(ok, false).post(question);
    expect(res.status).toBe(429);
  });

  it('answers 502 when the provider fails', async () => {
    const failing: ChefProvider = {
      name: 'bad',
      generate: async () => {
        throw new ChefError('boom');
      },
    };
    expect((await setup(failing).post(question)).status).toBe(502);
    expect((await setup(new ChefError('no key')).post(question)).status).toBe(502);
  });
});
