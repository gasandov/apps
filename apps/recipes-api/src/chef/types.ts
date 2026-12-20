export interface ChefMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp';

/** An image for vision models, sent along with the last user message. Never stored. */
export interface ChefImage {
  readonly mediaType: ImageMediaType;
  readonly base64: string;
}

export interface ChefRequest {
  readonly image?: ChefImage;
  readonly system: string;
  readonly messages: readonly ChefMessage[];
  readonly maxTokens?: number;
}

/** One interface for every model CHEF can talk to. Returns the raw text of the reply. */
export interface ChefProvider {
  readonly name: string;
  generate(request: ChefRequest): Promise<string>;
}

export class ChefError extends Error {}

export function toDataUri({ mediaType, base64 }: ChefImage): string {
  return `data:${mediaType};base64,${base64}`;
}
