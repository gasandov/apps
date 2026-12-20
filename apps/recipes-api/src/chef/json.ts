import { ChefError, type ChefProvider, type ChefRequest } from './types';

/** Models often wrap JSON in a code fence or add text around it: keep only the object. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new ChefError('The model reply has no JSON object');
  }
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new ChefError('The model reply is not valid JSON');
  }
}

/**
 * Asks the provider for JSON and checks it with `parse`, which returns the typed value
 * or null when the shape is wrong. Malformed replies are retried once, then rejected.
 */
export async function generateJson<T>(
  provider: ChefProvider,
  request: ChefRequest,
  parse: (value: unknown) => T | null,
  attempts = 2,
): Promise<T> {
  let lastError = new ChefError('No attempts were made');
  for (let i = 0; i < attempts; i++) {
    const text = await provider.generate(request);
    try {
      const parsed = parse(extractJson(text));
      if (parsed !== null) return parsed;
      lastError = new ChefError('The model reply has the wrong shape');
    } catch (error) {
      if (!(error instanceof ChefError)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}
