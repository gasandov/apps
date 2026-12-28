import { ERROR_BODY_MS } from '../../api-call';
import {
  ChefApiError,
  createChefClient,
  errorKindForStatus,
  LINK_LIMIT_MS,
  LinkImportError,
  MODEL_LIMIT_MS,
  uploadLimitMs,
  VIDEO_LIMIT_MS,
} from '../client';
import type { ChefErrorKind, MenuRequest } from '../types';

const DEVICE = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

type Call = { url: string; init: RequestInit | undefined };

function buildClient(
  respond: () => Response | Promise<Response>,
  getTurnstileToken: () => Promise<string> = async () => 'token-1',
) {
  const calls: Call[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return respond();
  };
  const client = createChefClient({
    baseUrl: 'https://api.test',
    getDeviceId: () => DEVICE,
    getTurnstileToken,
    fetcher,
  });
  return { client, calls };
}

async function kindOf(promise: Promise<unknown>): Promise<ChefErrorKind | undefined> {
  try {
    await promise;
  } catch (error) {
    return error instanceof ChefApiError ? error.kind : undefined;
  }
  return undefined;
}

const MENU_REQUEST: MenuRequest = {
  recipes: [],
  preferences: {
    days: [0],
    meals: ['lunch'],
    servings: 4,
    cuisines: [],
    restrictions: [],
    note: '',
  },
};

describe('chat', () => {
  it('sends the device ID, the bot-check token and the messages', async () => {
    const { client, calls } = buildClient(() =>
      Response.json({ reply: 'Hola' }, { headers: { 'X-Remaining': '7' } }),
    );
    const result = await client.chat([{ role: 'user', content: 'Hola' }]);
    expect(result).toEqual({ reply: 'Hola', remaining: 7 });
    expect(calls[0].url).toBe('https://api.test/chef/chat');
    expect(calls[0].init?.headers).toMatchObject({
      'X-Device-Id': DEVICE,
      'X-Turnstile-Token': 'token-1',
    });
    expect(calls[0].init?.body).toBe(
      JSON.stringify({ messages: [{ role: 'user', content: 'Hola' }] }),
    );
  });

  it('leaves remaining empty when the header is missing', async () => {
    const { client } = buildClient(() => Response.json({ reply: 'Hola' }));
    expect((await client.chat([{ role: 'user', content: 'Hola' }])).remaining).toBeUndefined();
  });

  it('reports a failed bot check without calling the API', async () => {
    const { client, calls } = buildClient(
      () => Response.json({}),
      async () => {
        throw new Error('cancelled');
      },
    );
    expect(await kindOf(client.chat([{ role: 'user', content: 'Hola' }]))).toBe('bot_check');
    expect(calls).toHaveLength(0);
  });

  it('reports offline when fetch cannot reach the server', async () => {
    const { client } = buildClient(() => {
      throw new TypeError('Network request failed');
    });
    expect(await kindOf(client.chat([{ role: 'user', content: 'Hola' }]))).toBe('offline');
  });

  it('reports an unusable reply as unavailable', async () => {
    const { client } = buildClient(() => Response.json({ nope: true }));
    expect(await kindOf(client.chat([{ role: 'user', content: 'Hola' }]))).toBe('unavailable');
  });
});

describe('menu', () => {
  it('returns the plan, with the repeated recipes', async () => {
    const plan = {
      items: [{ day: 0, meal: 'lunch', recipeId: 'r1', servings: 4 }],
      note: 'Listo',
      repeated: ['r1'],
    };
    const { client, calls } = buildClient(() => Response.json(plan));
    expect(await client.menu(MENU_REQUEST)).toEqual(plan);
    expect(calls[0].url).toBe('https://api.test/chef/menu');
  });

  it('treats a plan with a malformed item as unavailable', async () => {
    const { client } = buildClient(() =>
      Response.json({ items: [{ day: 'lunes' }], note: '', repeated: [] }),
    );
    expect(await kindOf(client.menu(MENU_REQUEST))).toBe('unavailable');
  });

  it('reports no matching recipes on 422', async () => {
    const { client } = buildClient(() =>
      Response.json({ error: 'no_matching_recipes' }, { status: 422 }),
    );
    expect(await kindOf(client.menu(MENU_REQUEST))).toBe('no_match');
  });
});

describe('usage', () => {
  it('asks with the device ID only, no bot check', async () => {
    let tokenRequested = false;
    const { client, calls } = buildClient(
      () => Response.json({ remaining: 6, limit: 10 }),
      async () => {
        tokenRequested = true;
        return 'x';
      },
    );
    expect(await client.usage()).toEqual({ remaining: 6, limit: 10 });
    expect(tokenRequested).toBe(false);
    expect(calls[0].url).toBe('https://api.test/chef/usage');
    expect(calls[0].init?.headers).toEqual({ 'X-Device-Id': DEVICE });
  });
});

describe('errorKindForStatus', () => {
  it.each([
    [400, 'invalid'],
    [403, 'bot_check'],
    [422, 'no_match'],
    [429, 'daily_limit'],
    [502, 'unavailable'],
    [503, 'unavailable'],
  ] as const)('maps %i to %s', (status, kind) => {
    expect(errorKindForStatus(status)).toBe(kind);
  });
});

describe('cook', () => {
  it('posts to /chef/cook and parses the picks', async () => {
    const { client, calls } = buildClient(() =>
      Response.json({ picks: [{ recipeId: 'a', tip: 'Prueba con panela.' }] }),
    );
    const reply = await client.cook({ have: ['huevo'], recipes: [] });
    expect(reply.picks).toEqual([{ recipeId: 'a', tip: 'Prueba con panela.' }]);
    expect(calls[0]?.url).toBe('https://api.test/chef/cook');
  });

  it('fails with unavailable when the reply has no picks list', async () => {
    const { client } = buildClient(() => Response.json({ nope: true }));
    expect(await kindOf(client.cook({ have: ['huevo'], recipes: [] }))).toBe('unavailable');
  });
});

describe('recipeChat', () => {
  const recipe = { title: 'Sopa', servings: 4, ingredients: ['1 cebolla'], steps: ['Hervir.'] };
  const messages = [{ role: 'user' as const, content: '¿Sin horno?' }];

  it('posts the recipe and messages to /chef/recipe-chat', async () => {
    const { client, calls } = buildClient(() => Response.json({ reply: 'Sí.' }));
    const reply = await client.recipeChat(recipe, messages);
    expect(reply.reply).toBe('Sí.');
    expect(calls[0]?.url).toBe('https://api.test/chef/recipe-chat');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ recipe, messages });
  });

  it('fails as unavailable when the reply has no text', async () => {
    const { client } = buildClient(() => Response.json({}));
    expect(await kindOf(client.recipeChat(recipe, messages))).toBe('unavailable');
  });
});

describe('import', () => {
  const none = { status: 'none', draft: null, missing: [] };

  it('posts pasted text as JSON to /import/text', async () => {
    const { client, calls } = buildClient(() => Response.json(none));
    const result = await client.importText('https://x.test/p', 'receta');
    expect(result.status).toBe('none');
    expect(calls[0]?.url).toBe('https://api.test/import/text');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      url: 'https://x.test/p',
      text: 'receta',
    });
  });

  it('posts the link as JSON to /import/link', async () => {
    const { client, calls } = buildClient(() => Response.json(none));
    await client.importLink('https://www.facebook.com/reel/1');
    expect(calls[0]?.url).toBe('https://api.test/import/link');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      url: 'https://www.facebook.com/reel/1',
    });
  });

  it.each([
    [503, 'auto_import_paused', 'paused'],
    [404, 'post_not_found', 'post_not_found'],
    [400, 'unsupported_link', 'unsupported_link'],
  ] as const)('maps the %i %s reply to the %s link error', async (status, code, kind) => {
    const { client } = buildClient(() => Response.json({ error: code }, { status }));
    const failure = await client.importLink('https://x.test/p').catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(LinkImportError);
    expect(failure instanceof LinkImportError && failure.kind).toBe(kind);
  });

  it('falls back to the status mapping for other link failures', async () => {
    const { client } = buildClient(() =>
      Response.json({ error: 'source_unavailable' }, { status: 502 }),
    );
    expect(await kindOf(client.importLink('https://x.test/p'))).toBe('unavailable');
  });

  it('does not send an import cancelled during the bot check', async () => {
    const controller = new AbortController();
    const { client, calls } = buildClient(
      () => Response.json(none),
      async () => {
        controller.abort(); // The user leaves just as the check passes.
        return 'token-1';
      },
    );
    const { signal } = controller;
    const image = new Blob(['x'], { type: 'image/png' });
    await expect(client.importLink('https://x.test/p', signal)).rejects.toThrow('cancelled');
    await expect(client.importText('', 'receta', signal)).rejects.toThrow('cancelled');
    await expect(client.importImage('', image, 'a.png', signal)).rejects.toThrow('cancelled');
    await expect(client.importVideo('', image, 'a.mp4', '', signal)).rejects.toThrow('cancelled');
    expect(calls).toHaveLength(0);
  });

  it('uploads a screenshot as multipart with the device and bot-check headers', async () => {
    const { client, calls } = buildClient(() => Response.json(none));
    await client.importImage('https://x.test/p', new Blob(['x'], { type: 'image/png' }), 'a.png');
    const init = calls[0]?.init;
    expect(calls[0]?.url).toBe('https://api.test/import/image');
    expect(init?.body).toBeInstanceOf(FormData);
    expect(init?.headers).toEqual({ 'X-Device-Id': DEVICE, 'X-Turnstile-Token': 'token-1' });
  });

  it('sends the caption with a video only when it is not empty', async () => {
    const { client, calls } = buildClient(() => Response.json(none));
    const video = new Blob(['x'], { type: 'video/mp4' });
    await client.importVideo('https://x.test/p', video, 'a.mp4', '');
    await client.importVideo('https://x.test/p', video, 'a.mp4', 'Mi receta');
    const [first, second] = calls.map((call) => call.init?.body);
    expect(first instanceof FormData && first.has('caption')).toBe(false);
    expect(second instanceof FormData && second.get('caption')).toBe('Mi receta');
  });

  it('uploads dictation audio to /import/transcribe and returns the text', async () => {
    const { client, calls } = buildClient(() => Response.json({ text: 'mezcla la harina' }));
    const audio = new Blob(['x'], { type: 'audio/mp4' });
    expect(await client.transcribeAudio(audio, 'dictation.m4a')).toBe('mezcla la harina');
    expect(calls[0]?.url).toBe('https://api.test/import/transcribe');
    const body = calls[0]?.init?.body;
    expect(body instanceof FormData && body.has('audio')).toBe(true);
  });

  it('does not upload dictation audio when the user left during the bot check', async () => {
    const controller = new AbortController();
    const { client, calls } = buildClient(
      () => Response.json({ text: 'x' }),
      async () => {
        controller.abort();
        return 'token-1';
      },
    );
    const audio = new Blob(['x'], { type: 'audio/mp4' });
    await expect(client.transcribeAudio(audio, 'a.m4a', controller.signal)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('maps transcription errors like the other calls', async () => {
    const audio = new Blob(['x'], { type: 'audio/mp4' });
    const odd = buildClient(() => Response.json({ nope: true }));
    expect(await kindOf(odd.client.transcribeAudio(audio, 'a.m4a'))).toBe('unavailable');
    const limited = buildClient(() => new Response('', { status: 429 }));
    expect(await kindOf(limited.client.transcribeAudio(audio, 'a.m4a'))).toBe('daily_limit');
    const offline = buildClient(() => Promise.reject(new TypeError('network')));
    expect(await kindOf(offline.client.transcribeAudio(audio, 'a.m4a'))).toBe('offline');
  });

  it('maps a 429 to daily_limit and a bad body to unavailable', async () => {
    const limited = buildClient(() => new Response('', { status: 429 }));
    expect(await kindOf(limited.client.importText('https://x.test', 'a'))).toBe('daily_limit');
    const odd = buildClient(() => Response.json({ status: 'complete' }));
    expect(await kindOf(odd.client.importText('https://x.test', 'a'))).toBe('unavailable');
  });
});

describe('time limits', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const never = () => new Promise<never>(() => undefined);
  const question = [{ role: 'user', content: 'Hola' }] as const;

  /** Whether the call is still waiting just before `limitMs`, and how it ends at that time. */
  async function endAt(limitMs: number, call: Promise<unknown>) {
    const ended = jest.fn();
    const kind = kindOf(call).finally(ended);
    await jest.advanceTimersByTimeAsync(limitMs - 1);
    expect(ended).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    return kind;
  }

  it('ends and aborts a request that never gets an answer', async () => {
    const { client, calls } = buildClient(never);
    expect(await endAt(MODEL_LIMIT_MS, client.chat(question))).toBe('unavailable');
    expect(calls[0]?.init?.signal?.aborted).toBe(true);
  });

  it('ends an answer whose body never arrives', async () => {
    const response = Response.json({});
    jest.spyOn(response, 'json').mockReturnValue(never());
    const { client } = buildClient(() => response);
    expect(await endAt(MODEL_LIMIT_MS, client.chat(question))).toBe('unavailable');
  });

  it('says why it was refused although the body of the error never arrives', async () => {
    const response = new Response('', { status: 429 });
    jest.spyOn(response, 'json').mockReturnValue(never());
    const { client } = buildClient(() => response);
    expect(await endAt(ERROR_BODY_MS, client.chat(question))).toBe('daily_limit');
  });

  it('gives a link the time of all its steps, and a video the time to upload it', async () => {
    const { client } = buildClient(never);
    expect(await endAt(LINK_LIMIT_MS, client.importLink('https://x.test/p'))).toBe('unavailable');
    const video = new Blob(['x'.repeat(64_000)], { type: 'video/mp4' });
    expect(uploadLimitMs(video.size)).toBe(1000);
    const upload = client.importVideo('', video, 'a.mp4', '');
    expect(await endAt(VIDEO_LIMIT_MS + 1000, upload)).toBe('unavailable');
  });

  it('does not abort an import already sent when the user leaves', async () => {
    const controller = new AbortController();
    const { client, calls } = buildClient(never);
    const call = client.importLink('https://x.test/p', controller.signal);
    await jest.advanceTimersByTimeAsync(0);
    controller.abort();
    expect(calls[0]?.init?.signal?.aborted).toBe(false);
    expect(await endAt(LINK_LIMIT_MS, call)).toBe('unavailable');
  });
});
