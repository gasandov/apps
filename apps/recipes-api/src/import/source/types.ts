/** What a post source reads from a public social post. */
export interface SourcePost {
  /** The post's own text; empty when it has none. */
  readonly caption: string;
  /** Direct link to the video file, or null when the post has no video. */
  readonly videoUrl: string | null;
}

export type SourceErrorCode =
  | 'not_found' // nothing came back: private, deleted or not a post
  | 'unsupported' // the link is not from a network this source reads
  | 'unavailable'; // the provider failed or could not be reached

export class SourceError extends Error {
  constructor(
    readonly code: SourceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}

/** Reads public posts through a scraping provider. Apify first; Bright Data can plug in later. */
export interface PostSource {
  readonly name: string;
  /** Caption and video link of the post at `url`. Throws SourceError. */
  getPost(url: string): Promise<SourcePost>;
  /** Up to `limit` comment texts, oldest first as the provider returns them. Throws SourceError. */
  getComments(url: string, limit: number): Promise<readonly string[]>;
}
