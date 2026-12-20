import { describe, expect, it, vi } from 'vitest';
import { createClaudeProvider } from './claude';
import { extractJson, generateJson } from './json';
import { selectProvider } from './select';
import { ChefError, type ChefProvider } from './types';
import { createWorkersAiProvider, WORKERS_AI_MODELS } from './workers-ai';

const request = { system: 'Eres CHEF', messages: [{ role: 'user', content: 'hola' }] } as const;

function fakeProvider(replies: string[]): ChefProvider {
  return { name: 'fake', generate: vi.fn(async () => replies.shift() ?? '') };
}
const parseDish = (v: unknown) =>
  typeof v === 'object' && v !== null && 'dish' in v && typeof v.dish === 'string' ? v.dish : null;

describe('extractJson', () => {
  it('reads JSON wrapped in a code fence', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
  it('rejects text without JSON', () => {
    expect(() => extractJson('no json')).toThrow(ChefError);
    expect(() => extractJson('{broken')).toThrow(ChefError);
  });
});

describe('generateJson', () => {
  it('returns the parsed value', async () => {
    expect(await generateJson(fakeProvider(['{"dish":"pozole"}']), request, parseDish)).toBe(
      'pozole',
    );
  });
  it('retries once after a malformed reply', async () => {
    const provider = fakeProvider(['oops', '{"dish":"mole"}']);
    expect(await generateJson(provider, request, parseDish)).toBe('mole');
    expect(provider.generate).toHaveBeenCalledTimes(2);
  });
  it('rejects a wrong shape after the attempts run out', async () => {
    await expect(
      generateJson(fakeProvider(['{"x":1}', '{"x":2}']), request, parseDish),
    ).rejects.toThrow('wrong shape');
  });
});

describe('Claude provider', () => {
  // `as never`: the SDK client has a large type; the tests fake only `messages.create`.
  it('sends the request and joins text blocks', async () => {
    const create = vi.fn(async () => ({
      content: [
        { type: 'text', text: 'Ho' },
        { type: 'text', text: 'la' },
      ],
    }));
    const provider = createClaudeProvider('key', { messages: { create } } as never);
    expect(await provider.generate(request)).toBe('Hola');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'claude-haiku-5-5', system: 'Eres CHEF' }),
    );
  });
  it('fails when there is no text', async () => {
    const create = vi.fn(async () => ({ content: [] }));
    const provider = createClaudeProvider('key', { messages: { create } } as never);
    await expect(provider.generate(request)).rejects.toThrow(ChefError);
  });
});

describe('Workers AI provider', () => {
  it('uses the chosen model and puts the system prompt first', async () => {
    const run = vi.fn(async () => ({ response: 'Hola' }));
    const provider = createWorkersAiProvider({ run }, 'mistral');
    expect(await provider.generate(request)).toBe('Hola');
    expect(run).toHaveBeenCalledWith(
      WORKERS_AI_MODELS.mistral,
      expect.objectContaining({
        messages: [{ role: 'system', content: 'Eres CHEF' }, request.messages[0]],
      }),
    );
  });
  it('fails on an unexpected result', async () => {
    const provider = createWorkersAiProvider({ run: async () => ({}) });
    await expect(provider.generate(request)).rejects.toThrow(ChefError);
  });
});

describe('selectProvider', () => {
  const ai = { run: async () => ({ response: 'x' }) };
  it('defaults to llama', () => {
    expect(selectProvider({ AI: ai }).name).toBe('workers-ai:llama');
  });
  it('follows the setting and the override', () => {
    expect(selectProvider({ AI: ai, CHEF_PROVIDER: 'mistral' }).name).toBe('workers-ai:mistral');
    expect(selectProvider({ AI: ai, ANTHROPIC_API_KEY: 'k' }, 'claude').name).toBe('claude');
  });
  it('rejects unknown names and a missing key', () => {
    expect(() => selectProvider({ AI: ai }, 'gpt')).toThrow('Unknown');
    expect(() => selectProvider({ AI: ai }, 'claude')).toThrow('ANTHROPIC_API_KEY');
  });
});
