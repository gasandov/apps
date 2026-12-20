import Anthropic from '@anthropic-ai/sdk';
import { ChefError, type ChefProvider, type ChefRequest } from './types';

export const CLAUDE_MODEL = 'claude-haiku-5-5';
const DEFAULT_MAX_TOKENS = 1024;

export function createClaudeProvider(
  apiKey: string,
  client = new Anthropic({ apiKey }),
): ChefProvider {
  return {
    name: 'claude',
    async generate({ system, messages, maxTokens }: ChefRequest) {
      const response = await client.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: maxTokens ?? DEFAULT_MAX_TOKENS,
        system,
        messages: messages.map(({ role, content }) => ({ role, content })),
      });
      const text = response.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('');
      if (!text) throw new ChefError('Claude returned no text');
      return text;
    },
  };
}
