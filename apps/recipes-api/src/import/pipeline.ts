import type { ImportReply } from '@apps/shared';
import type { ChefProvider } from '../chef/types';
import type { AiBinding } from '../chef/workers-ai';
import { toBase64 } from './image';
import { SourceError, type PostSource } from './source/types';
import { draftFromText, MAX_IMPORT_TEXT } from './text';
import { joinCaptionAndTranscript, MAX_VIDEO_BYTES, type Transcriber } from './video';

/** Comment cap chosen by the owner on 2026-12-22. */
export const MAX_PIPELINE_COMMENTS = 5;

/** Which step found the recipe; null when none did. */
export type PipelineStep = 'caption' | 'audio' | 'comments';

export interface PipelineResult {
  readonly reply: ImportReply;
  readonly step: PipelineStep | null;
}

export interface PipelineDeps {
  readonly source: PostSource;
  readonly provider: ChefProvider;
  readonly ai: AiBinding;
  readonly transcribe: Transcriber;
  readonly fetcher?: typeof fetch;
}

const NONE: ImportReply = { status: 'none', draft: null, missing: [] };

/** A complete or partial draft ends the search; the review screen asks for what is missing. */
function foundRecipe(reply: ImportReply): boolean {
  return reply.status !== 'none';
}

/** The video file, or null when it is missing, too large or cannot be downloaded (the step is then skipped). */
async function downloadVideo(url: string, fetcher: typeof fetch): Promise<Uint8Array | null> {
  try {
    const response = await fetcher(url);
    if (!response.ok) return null;
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_VIDEO_BYTES) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length === 0 || bytes.length > MAX_VIDEO_BYTES ? null : bytes;
  } catch {
    return null;
  }
}

/** What the video says, or '' when it has no usable audio. */
async function transcribeVideo(
  videoUrl: string | null,
  { ai, transcribe, fetcher = fetch }: PipelineDeps,
): Promise<string> {
  if (videoUrl === null) return '';
  const bytes = await downloadVideo(videoUrl, fetcher);
  return bytes === null ? '' : transcribe(ai, toBase64(bytes));
}

/** The first comments as one text; '' when the provider fails or there are none. */
async function readComments(source: PostSource, url: string): Promise<string> {
  try {
    const comments = await source.getComments(url, MAX_PIPELINE_COMMENTS);
    const lines = comments.map((comment) => comment.trim()).filter(Boolean);
    return lines.map((comment, i) => `Comentario ${i + 1}: ${comment}`).join('\n');
  } catch (error) {
    if (error instanceof SourceError) return '';
    throw error;
  }
}

/**
 * Looks for a recipe in a public post: the caption first, then the video's audio, then up to 5 comments.
 * Each step runs only when the one before found nothing. Throws SourceError when the post itself cannot be read.
 */
export async function findRecipe(url: string, deps: PipelineDeps): Promise<PipelineResult> {
  const { source, provider } = deps;
  const post = await source.getPost(url);
  const caption = post.caption.trim();

  if (caption) {
    const reply = await draftFromText(provider, { url, text: caption.slice(0, MAX_IMPORT_TEXT) });
    if (foundRecipe(reply)) return { reply, step: 'caption' };
  }

  const transcript = await transcribeVideo(post.videoUrl, deps);
  if (transcript) {
    const text = joinCaptionAndTranscript(caption, transcript);
    const reply = await draftFromText(provider, { url, text });
    if (foundRecipe(reply)) return { reply, step: 'audio' };
  }

  const comments = await readComments(source, url);
  if (comments) {
    const text = [caption && `Pie de foto: ${caption}`, comments]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_IMPORT_TEXT);
    const reply = await draftFromText(provider, { url, text });
    if (foundRecipe(reply)) return { reply, step: 'comments' };
  }

  return { reply: NONE, step: null };
}
