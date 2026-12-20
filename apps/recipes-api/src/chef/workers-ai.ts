import { ChefError, toDataUri, type ChefImage, type ChefProvider, type ChefRequest } from './types';

/** The only part of the Workers AI binding CHEF uses (keeps tests free of Cloudflare types). */
export interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

export const WORKERS_AI_MODELS = {
  llama: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  mistral: '@cf/mistralai/mistral-small-3.1-24b-instruct',
} as const;

/** Models that read images. Mistral Small 3.1 does both; Llama 3.3 is text only, so it uses Llama 3.2 Vision. */
export const WORKERS_AI_VISION_MODELS = {
  llama: '@cf/meta/llama-3.2-11b-vision-instruct',
  mistral: '@cf/mistralai/mistral-small-3.1-24b-instruct',
} as const;

export type WorkersAiModelKey = keyof typeof WORKERS_AI_MODELS;
const DEFAULT_MAX_TOKENS = 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Text models answer `{ response }`; the vision models answer in OpenAI form (`choices[0].message.content`). */
function readResponse(result: unknown): string | null {
  if (!isRecord(result)) return null;
  if (typeof result.response === 'string') return result.response;
  const [choice] = Array.isArray(result.choices) ? result.choices : [];
  const content = isRecord(choice) && isRecord(choice.message) ? choice.message.content : null;
  return typeof content === 'string' ? content : null;
}

function visionInput(
  modelKey: WorkersAiModelKey,
  messages: readonly { role: string; content: string }[],
  image: ChefImage,
  max_tokens: number,
) {
  const uri = toDataUri(image);
  // Llama Vision takes the image beside the messages; Mistral takes it inside the last message.
  if (modelKey === 'llama') return { messages, image: uri, max_tokens };
  return {
    messages: messages.map((message, index) =>
      index === messages.length - 1
        ? {
            role: message.role,
            content: [
              { type: 'text', text: message.content },
              { type: 'image_url', image_url: { url: uri } },
            ],
          }
        : message,
    ),
    max_tokens,
  };
}

export function createWorkersAiProvider(
  ai: AiBinding,
  modelKey: WorkersAiModelKey = 'llama',
): ChefProvider {
  return {
    name: `workers-ai:${modelKey}`,
    async generate({ system, messages, maxTokens, image }: ChefRequest) {
      const max_tokens = maxTokens ?? DEFAULT_MAX_TOKENS;
      const history = [{ role: 'system', content: system }, ...messages];
      const result = image
        ? await ai.run(
            WORKERS_AI_VISION_MODELS[modelKey],
            visionInput(modelKey, history, image, max_tokens),
          )
        : await ai.run(WORKERS_AI_MODELS[modelKey], { messages: history, max_tokens });
      const text = readResponse(result);
      if (!text) throw new ChefError('Workers AI returned no text');
      return text;
    },
  };
}
