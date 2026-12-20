import { createClaudeProvider } from './claude';
import { ChefError, type ChefProvider } from './types';
import { createWorkersAiProvider, type AiBinding } from './workers-ai';

export const PROVIDER_NAMES = ['claude', 'llama', 'mistral'] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

export interface ChefEnv {
  readonly AI: AiBinding;
  readonly ANTHROPIC_API_KEY?: string;
  /** Which provider CHEF uses; defaults to llama (free). */
  readonly CHEF_PROVIDER?: string;
}

function isProviderName(value: string): value is ProviderName {
  return PROVIDER_NAMES.some((name) => name === value);
}

export function selectProvider(env: ChefEnv, override?: string): ChefProvider {
  const name = override ?? env.CHEF_PROVIDER ?? 'llama';
  if (!isProviderName(name)) throw new ChefError(`Unknown CHEF provider: ${name}`);
  if (name === 'claude') {
    if (!env.ANTHROPIC_API_KEY) throw new ChefError('ANTHROPIC_API_KEY is not set');
    return createClaudeProvider(env.ANTHROPIC_API_KEY);
  }
  return createWorkersAiProvider(env.AI, name);
}
