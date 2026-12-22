import {
  parseChatReply,
  parseCookReply,
  parseImportResult,
  parseMenuReply,
  parseTranscript,
  parseUsage,
} from './parse-reply';
import type {
  ChatRecipe,
  ChatReply,
  ChefErrorKind,
  ChefMessage,
  CookReply,
  CookRequest,
  MenuReply,
  MenuRequest,
  ImportResult,
  Usage,
} from './types';

/** Why a link import failed in a way worth its own message (the API's error codes). */
export type LinkImportErrorKind = 'paused' | 'post_not_found' | 'unsupported_link';

const LINK_ERROR_CODES: Readonly<Record<string, LinkImportErrorKind>> = {
  auto_import_paused: 'paused',
  post_not_found: 'post_not_found',
  unsupported_link: 'unsupported_link',
};

/** A link import the API refused for a reason the screen can explain. */
export class LinkImportError extends Error {
  readonly kind: LinkImportErrorKind;

  constructor(kind: LinkImportErrorKind) {
    super(kind);
    this.name = 'LinkImportError';
    this.kind = kind;
  }
}

/** Reads the API's `{ error }` code from a failed reply and throws its link error, if it has one. */
async function throwLinkError(res: Response): Promise<void> {
  const body: unknown = await res.json().catch(() => null);
  if (typeof body !== 'object' || body === null || !('error' in body)) return;
  const kind = typeof body.error === 'string' ? LINK_ERROR_CODES[body.error] : undefined;
  if (kind) throw new LinkImportError(kind);
}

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
  /** Turns pasted post text into a recipe draft. */
  importText: (url: string, text: string) => Promise<ImportResult>;
  /** Finds the recipe of a public Facebook post from its link alone (caption, audio, comments). */
  importLink: (url: string) => Promise<ImportResult>;
  /** Turns a screenshot of a post into a recipe draft. */
  importImage: (url: string, image: Blob, name: string) => Promise<ImportResult>;
  /** Turns a saved video (and its optional caption) into a recipe draft. */
  importVideo: (url: string, video: Blob, name: string, caption: string) => Promise<ImportResult>;
  /** Turns a dictation recording into text only (Whisper). Does not use up an import; the draft step does. */
  transcribeAudio: (audio: Blob, name: string) => Promise<string>;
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

  async function send(
    path: string,
    init: RequestInit,
    onFailure?: (res: Response) => Promise<void>,
  ): Promise<Response> {
    let res: Response;
    try {
      res = await fetcher(`${baseUrl}${path}`, init);
    } catch {
      // fetch only throws when no answer came back at all: no network, or the server is unreachable.
      throw new ChefApiError('offline');
    }
    if (!res.ok) {
      await onFailure?.(res);
      throw new ChefApiError(errorKindForStatus(res.status));
    }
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
  async function post(
    path: string,
    body: unknown,
    onFailure?: (res: Response) => Promise<void>,
  ): Promise<Response> {
    return postBody(path, JSON.stringify(body), { 'Content-Type': 'application/json' }, onFailure);
  }

  /** Same as `post`, with a ready body; a FormData body sets its own multipart Content-Type. */
  async function postBody(
    path: string,
    body: string | FormData,
    headers: Readonly<Record<string, string>> = {},
    onFailure?: (res: Response) => Promise<void>,
  ): Promise<Response> {
    let token: string;
    try {
      token = await getTurnstileToken();
    } catch {
      throw new ChefApiError('bot_check');
    }
    return send(
      path,
      {
        method: 'POST',
        headers: {
          ...headers,
          'X-Device-Id': getDeviceId(),
          'X-Turnstile-Token': token,
        },
        body,
      },
      onFailure,
    );
  }

  async function readImport(res: Response): Promise<ImportResult> {
    const result = parseImportResult(await readJson(res));
    if (!result) throw new ChefApiError('unavailable');
    return result;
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
    async importText(url, text) {
      return readImport(await post('/import/text', { url, text }));
    },
    async importLink(url) {
      return readImport(await post('/import/link', { url }, throwLinkError));
    },
    async importImage(url, image, name) {
      const form = new FormData();
      form.append('url', url);
      form.append('image', image, name);
      return readImport(await postBody('/import/image', form));
    },
    async importVideo(url, video, name, caption) {
      const form = new FormData();
      form.append('url', url);
      form.append('video', video, name);
      if (caption !== '') form.append('caption', caption);
      return readImport(await postBody('/import/video', form));
    },
    async transcribeAudio(audio, name) {
      const form = new FormData();
      form.append('audio', audio, name);
      const text = parseTranscript(await readJson(await postBody('/import/transcribe', form)));
      if (text === undefined) throw new ChefApiError('unavailable');
      return text;
    },
    async usage() {
      const res = await send('/chef/usage', { headers: { 'X-Device-Id': getDeviceId() } });
      const usage = parseUsage(await readJson(res));
      if (!usage) throw new ChefApiError('unavailable');
      return usage;
    },
  };
}
