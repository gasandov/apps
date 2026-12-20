export interface ChefMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface ChefRequest {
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
