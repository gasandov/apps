import { withTimeLimit } from '../time-limit';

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

/**
 * Longest wait for each kind of request, from sending it to reading the whole answer (the bot
 * check has its own limit). They only free the app from a connection that died: an answer cut off
 * has already cost a daily use. So they add up slow versions of the API's own steps
 * (it sets no limit for models; those times are estimates):
 * - a model writing up to 2,000 tokens, about 60 s when slow, asked again once if its JSON is bad;
 * - Whisper, about 60 s for a long recording;
 * - 30 s to spare for the network, the guard and a cold start.
 */
const MODEL_CALL_MS = 60_000;
const WHISPER_MS = 60_000;
const SPARE_MS = 30_000;

/** One draft, plan, set of tips or chat answer. */
export const MODEL_LIMIT_MS = 2 * MODEL_CALL_MS + SPARE_MS;
/** Text of a recording, without the upload. */
export const TRANSCRIBE_LIMIT_MS = WHISPER_MS + SPARE_MS;
/** Text of a video and then its draft, without the upload. */
export const VIDEO_LIMIT_MS = WHISPER_MS + MODEL_LIMIT_MS;
/**
 * The API reads its monthly budget (10 s), the post and its comments (30 s each), downloads the
 * video (up to 25 MB, about 30 s), transcribes it, and writes up to three drafts. Asking all three
 * again is not counted: it should only pass the limit with a slow model too.
 */
export const LINK_LIMIT_MS = 100_000 + WHISPER_MS + 3 * MODEL_CALL_MS + SPARE_MS;
/** Only reads a counter: no model, and nothing is spent. */
export const USAGE_LIMIT_MS = 20_000;
/** A slow phone connection, 512 kbit/s: 25 MB take almost 7 minutes. */
const SLOW_UPLOAD_BYTES_PER_MS = 64;

/** Extra time for a file, by its size. */
export function uploadLimitMs(bytes: number): number {
  return Math.ceil(bytes / SLOW_UPLOAD_BYTES_PER_MS);
}

export type ChefClientDeps = Readonly<{
  baseUrl: string;
  getDeviceId: () => string;
  /** A fresh single-use Turnstile token (the bot check); the signal cancels the check. */
  getTurnstileToken: (signal?: AbortSignal) => Promise<string>;
  fetcher?: typeof fetch;
}>;

type SendOptions = Readonly<{
  limitMs: number;
  onFailure?: (res: Response) => Promise<void>;
}>;

/**
 * What a POST may add. The signal cancels it only until it is sent: after that the use is spent,
 * so the caller decides what to do with the answer.
 */
type PostOptions = SendOptions &
  Readonly<{
    headers?: Readonly<Record<string, string>>;
    signal?: AbortSignal;
  }>;

/** A whole answer: its JSON body and the uses left today, if the API said so. */
type Reply = Readonly<{ body: unknown; remaining: number | undefined }>;

/**
 * The `signal` of an import or a transcription cancels it until it is sent, so leaving in time
 * costs no import.
 */
export type ChefClient = Readonly<{
  chat: (messages: readonly ChefMessage[]) => Promise<ChatReply>;
  menu: (request: MenuRequest) => Promise<MenuReply>;
  cook: (request: CookRequest) => Promise<CookReply>;
  /** Asks about one saved recipe; the API answers only from it. */
  recipeChat: (recipe: ChatRecipe, messages: readonly ChefMessage[]) => Promise<ChatReply>;
  /** Turns pasted post text into a recipe draft. */
  importText: (url: string, text: string, signal?: AbortSignal) => Promise<ImportResult>;
  /** Finds the recipe of a public Facebook post from its link alone (caption, audio, comments). */
  importLink: (url: string, signal?: AbortSignal) => Promise<ImportResult>;
  /** Turns a screenshot of a post into a recipe draft. */
  importImage: (
    url: string,
    image: Blob,
    name: string,
    signal?: AbortSignal,
  ) => Promise<ImportResult>;
  /** Turns a saved video (and its optional caption) into a recipe draft. */
  importVideo: (
    url: string,
    video: Blob,
    name: string,
    caption: string,
    signal?: AbortSignal,
  ) => Promise<ImportResult>;
  /** Turns a dictation recording into text only (Whisper). Does not use up an import; the draft step does. */
  transcribeAudio: (audio: Blob, name: string, signal?: AbortSignal) => Promise<string>;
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

  async function request(
    path: string,
    init: RequestInit,
    onFailure: SendOptions['onFailure'],
  ): Promise<Reply> {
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
    return { body: await res.json(), remaining: remainingFrom(res) };
  }

  /** Sends a request and reads its answer; one that takes too long is aborted. */
  async function send(
    path: string,
    init: RequestInit,
    { limitMs, onFailure }: SendOptions,
  ): Promise<Reply> {
    try {
      return await withTimeLimit(limitMs, (signal) =>
        request(path, { ...init, signal }, onFailure),
      );
    } catch (error) {
      if (error instanceof ChefApiError || error instanceof LinkImportError) throw error;
      throw new ChefApiError('unavailable'); // Out of time, or a body that is not JSON.
    }
  }

  /** A POST that counts against the daily limit, so it carries the bot-check token. */
  async function post(path: string, body: unknown, options: PostOptions): Promise<Reply> {
    return postBody(path, JSON.stringify(body), {
      ...options,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /** Same as `post`, with a ready body; a FormData body sets its own multipart Content-Type. */
  async function postBody(
    path: string,
    body: string | FormData,
    { headers, signal, ...options }: PostOptions,
  ): Promise<Reply> {
    let token: string;
    try {
      token = await getTurnstileToken(signal);
    } catch {
      throw new ChefApiError('bot_check');
    }
    // Cancelled just as the check passed. No message for this: the user has left.
    if (signal?.aborted) throw new Error('Request cancelled');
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
      options,
    );
  }

  function readImport({ body }: Reply): ImportResult {
    const result = parseImportResult(body);
    if (!result) throw new ChefApiError('unavailable');
    return result;
  }

  return {
    async chat(messages) {
      const { body, remaining } = await post(
        '/chef/chat',
        { messages },
        { limitMs: MODEL_LIMIT_MS },
      );
      const reply = parseChatReply(body, remaining);
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async menu(request) {
      const { body } = await post('/chef/menu', request, { limitMs: MODEL_LIMIT_MS });
      const reply = parseMenuReply(body);
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async cook(request) {
      const { body } = await post('/chef/cook', request, { limitMs: MODEL_LIMIT_MS });
      const reply = parseCookReply(body);
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async recipeChat(recipe, messages) {
      const { body, remaining } = await post(
        '/chef/recipe-chat',
        { recipe, messages },
        { limitMs: MODEL_LIMIT_MS },
      );
      const reply = parseChatReply(body, remaining);
      if (!reply) throw new ChefApiError('unavailable');
      return reply;
    },
    async importText(url, text, signal) {
      return readImport(
        await post('/import/text', { url, text }, { limitMs: MODEL_LIMIT_MS, signal }),
      );
    },
    async importLink(url, signal) {
      return readImport(
        await post(
          '/import/link',
          { url },
          { limitMs: LINK_LIMIT_MS, onFailure: throwLinkError, signal },
        ),
      );
    },
    async importImage(url, image, name, signal) {
      const form = new FormData();
      form.append('url', url);
      form.append('image', image, name);
      return readImport(
        await postBody('/import/image', form, {
          limitMs: MODEL_LIMIT_MS + uploadLimitMs(image.size),
          signal,
        }),
      );
    },
    async importVideo(url, video, name, caption, signal) {
      const form = new FormData();
      form.append('url', url);
      form.append('video', video, name);
      if (caption !== '') form.append('caption', caption);
      return readImport(
        await postBody('/import/video', form, {
          limitMs: VIDEO_LIMIT_MS + uploadLimitMs(video.size),
          signal,
        }),
      );
    },
    async transcribeAudio(audio, name, signal) {
      const form = new FormData();
      form.append('audio', audio, name);
      const { body } = await postBody('/import/transcribe', form, {
        limitMs: TRANSCRIBE_LIMIT_MS + uploadLimitMs(audio.size),
        signal,
      });
      const text = parseTranscript(body);
      if (text === undefined) throw new ChefApiError('unavailable');
      return text;
    },
    async usage() {
      const { body } = await send(
        '/chef/usage',
        { headers: { 'X-Device-Id': getDeviceId() } },
        { limitMs: USAGE_LIMIT_MS },
      );
      const usage = parseUsage(body);
      if (!usage) throw new ChefApiError('unavailable');
      return usage;
    },
  };
}
