import { ChefError, type ChefProvider, type ChefRequest } from './types';

/** The only part of the Workers AI binding CHEF uses (keeps tests free of Cloudflare types). */
export interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

export const WORKERS_AI_MODELS = {
  llama: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  mistral: '@cf/mistralai/mistral-small-3.1-24b-instruct',
} as const;

export type WorkersAiModelKey = keyof typeof WORKERS_AI_MODELS;
const DEFAULT_MAX_TOKENS = 1024;

function readResponse(result: unknown): string | null {
  if (typeof result !== 'object' || result === null || !('response' in result)) return null;
  return typeof result.response === 'string' ? result.response : null;
}

export function createWorkersAiProvider(
  ai: AiBinding,
  modelKey: WorkersAiModelKey = 'llama',
): ChefProvider {
  return {
    name: `workers-ai:${modelKey}`,
    async generate({ system, messages, maxTokens }: ChefRequest) {
      const result = await ai.run(WORKERS_AI_MODELS[modelKey], {
        messages: [{ role: 'system', content: system }, ...messages],
        max_tokens: maxTokens ?? DEFAULT_MAX_TOKENS,
      });
      const text = readResponse(result);
      if (!text) throw new ChefError('Workers AI returned no text');
      return text;
    },
  };
}
