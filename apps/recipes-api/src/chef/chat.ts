import { Hono } from 'hono';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { selectProvider, type ChefEnv } from './select';
import { ChefError, type ChefMessage, type ChefProvider } from './types';

export const MAX_MESSAGES = 20;
export const MAX_MESSAGE_LENGTH = 2000;

/** CHEF always answers in Mexican Spanish and stays on cooking. */
export const CHAT_SYSTEM_PROMPT = [
  'Eres CHEF, un experto en cocina de todo el mundo.',
  'Responde siempre en español de México, con unidades métricas (g, ml) y tazas o cucharadas.',
  'Solo hablas de cocina, recetas, ingredientes, técnicas y planeación de comidas;',
  'si te preguntan otra cosa, di amablemente que solo puedes ayudar con cocina.',
  'Sé claro y breve.',
].join(' ');

function isRole(value: unknown): value is ChefMessage['role'] {
  return value === 'user' || value === 'assistant';
}

/** Returns the validated conversation, or null when the body is not a usable chat request. */
export function parseChatBody(body: unknown): ChefMessage[] | null {
  if (typeof body !== 'object' || body === null || !('messages' in body)) return null;
  const { messages } = body;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    return null;
  }
  const result: ChefMessage[] = [];
  for (const item of messages) {
    if (typeof item !== 'object' || item === null) return null;
    const role: unknown = 'role' in item ? item.role : undefined;
    const content: unknown = 'content' in item ? item.content : undefined;
    if (!isRole(role) || typeof content !== 'string') return null;
    const text = content.trim();
    if (text.length === 0 || text.length > MAX_MESSAGE_LENGTH) return null;
    result.push({ role, content: text });
  }
  return result.at(-1)?.role === 'user' ? result : null;
}

export interface ChefRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
}

type Bindings = GuardBindings & ChefEnv;

/** POST /chef/chat: one JSON reply per question; the provider is the Worker setting CHEF_PROVIDER. */
export function createChefRoutes({ fetcher, getProvider = selectProvider }: ChefRouteDeps = {}) {
  const routes = new Hono<{ Bindings: Bindings }>();

  routes.post('/chat', guestGuard('chef', fetcher), async (c) => {
    const messages = parseChatBody(await c.req.json().catch(() => null));
    if (!messages) return c.json({ error: 'invalid_request' }, 400);
    try {
      const provider = getProvider(c.env);
      const reply = await provider.generate({ system: CHAT_SYSTEM_PROMPT, messages });
      return c.json({ reply });
    } catch (error) {
      if (!(error instanceof ChefError)) throw error;
      return c.json({ error: 'chef_unavailable' }, 502);
    }
  });

  return routes;
}
