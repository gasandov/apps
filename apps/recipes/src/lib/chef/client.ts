import { parseChatReply, parseCookReply, parseMenuReply, parseUsage } from './parse-reply';
import type {
  ChatRecipe,
  ChatReply,
  ChefErrorKind,
  ChefMessage,
  CookReply,
  CookRequest,
  MenuReply,
  MenuRequest,
  Usage,
} from './types';

/** A CHEF API call that failed; `kind` says why, so the screen picks the Spanish message. */
export class ChefApiError extends Error {
  readonly kind: ChefErrorKind;

  constructor(kind: ChefErrorKind) {
    super(kind);
    this.name = 'ChefApiError';
    this.kind = kind;
  }
}

export type ChefClientDeps = Readonly<{
  baseUrl: string;
  getDeviceId: () => string;
  /** A fresh single-use Turnstile token (the bot check). */
  getTurnstileToken: () => Promise<string>;
  fetcher?: typeof fetch;
}>;

export type ChefClient = Readonly<{
  chat: (messages: readonly ChefMessage[]) => Promise<ChatReply>;
  menu: (request: MenuRequest) => Promise<MenuReply>;
  cook: (request: CookRequest) => Promise<CookReply>;
  /** Asks about one saved recipe; the API answers only from it. */
  recipeChat: (recipe: ChatRecipe, messages: readonly ChefMessage[]) => Promise<ChatReply>;
  usage: () => Promise<Usage>;
}>;

/** Maps an HTTP status from the API to what the user can do about it. */
export function errorKindForStatus(status: number): ChefErrorKind {
  switch (status) {
    case 400:
      return 'invalid';
    case 403:
      return 'bot_check';
    case 422:
      return 'no_match';
    case 429:
      return 'daily_limit';
    default:
      return 'unavailable';
  }
}

function remainingFrom(res: Response): number | undefined {
  const header = res.headers.get('X-Remaining');
  const value = header === null ? Number.NaN : Number(header);
  return Number.isInteger(value) ? value : undefined;
}

export function createChefClient(deps: ChefClientDeps): ChefClient {
  const { baseUrl, getDeviceId, getTurnstileToken } = deps;
  const fetcher = deps.fetcher ?? fetch;

  async function send(path: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await fetcher(`${baseUrl}${path}`, init);
    } catch {
      // fetch only throws when no answer came back at all: no network, or the server is unreachable.
      throw new ChefApiError('offline');
    }
    if (!res.ok) throw new ChefApiError(errorKindForStatus(res.status));
    return res;
  }

  async function readJson(res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch {
      throw new ChefApiError('unavailable');
    }
  }

  /** A POST that counts against the daily limit, so it carries the bot-check token. */
  async function post(path: string, body: unknown): Promise<Response> {
    let token: string;
    try {
      token = await getTurnstileToken();
    } catch {
      throw new ChefApiError('bot_check');
    }
    return send(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Id': getDeviceId(),
        'X-Turnstile-Token': token,
      },
      body: JSON.stringify(body),
    });
  }

  return {
    async chat(messages) {
      const res = await post('/chef/chat', { messages });
      const reply = parseChatReply(await readJson(res), remainingFrom(res));
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async menu(request) {
      const res = await post('/chef/menu', request);
      const reply = parseMenuReply(await readJson(res));
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async cook(request) {
      const res = await post('/chef/cook', request);
      const reply = parseCookReply(await readJson(res));
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async recipeChat(recipe, messages) {
      const res = await post('/chef/recipe-chat', { recipe, messages });
      const reply = parseChatReply(await readJson(res), remainingFrom(res));
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async usage() {
      const res = await send('/chef/usage', { headers: { 'X-Device-Id': getDeviceId() } });
      const usage = parseUsage(await readJson(res));
      if (!usage) throw new ChefApiError('unavailable');
      return usage;
    },
  };
}
