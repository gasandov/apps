/** The language dictation is recognized in (Mexican Spanish, decision 0014). */
export const DICTATION_LOCALE = 'es-MX';

export type TranscriptionPath = 'on-device' | 'whisper';

/** Why a transcription failed. Only `permission-denied` rules out the fallback. */
export type TranscriptionFailure = 'permission-denied' | 'recognizer-failed' | 'upload-failed';

export class TranscriptionError extends Error {
  readonly reason: TranscriptionFailure;

  constructor(reason: TranscriptionFailure, options?: ErrorOptions) {
    super(`Transcription failed: ${reason}`, options);
    this.name = 'TranscriptionError';
    this.reason = reason;
  }
}

/** What the device or browser reports about its speech recognizer. */
export type RecognizerSupport = Readonly<{
  /** False when there is no recognizer at all (for example Firefox). */
  available: boolean;
  /** Locales the recognizer can handle, such as `es-MX` or `es_MX`. */
  locales: readonly string[];
}>;

export type TranscribeOptions = Readonly<{
  /** Live text so far; only the on-device path calls it. */
  onPartial?: (text: string) => void;
  /** Aborting means "the user pressed stop": finish and return what was said. */
  signal?: AbortSignal;
}>;

/** One way to turn dictation into text. The on-device recognizer (V4) and the recorder with Whisper (V5) both implement it. */
export type Transcriber = Readonly<{
  path: TranscriptionPath;
  /** Resolves with the full transcript; rejects with a `TranscriptionError`. */
  transcribe: (options: TranscribeOptions) => Promise<string>;
}>;

function normalizeLocale(locale: string): string {
  return locale.replaceAll('_', '-').toLowerCase();
}

/** True when the recognizer lists Mexican Spanish (`es-MX`, `es_MX`, any letter case). */
export function supportsDictationLocale(support: RecognizerSupport): boolean {
  const wanted = normalizeLocale(DICTATION_LOCALE);
  return support.locales.some((locale) => normalizeLocale(locale) === wanted);
}

/** On-device when the recognizer exists and speaks es-MX, Whisper otherwise. */
export function chooseTranscriptionPath(support: RecognizerSupport): TranscriptionPath {
  return support.available && supportsDictationLocale(support) ? 'on-device' : 'whisper';
}

/**
 * The path to try after `path` failed with `reason`, or null when there is none:
 * a denied microphone blocks both paths, and Whisper is the last resort.
 */
export function fallbackPath(
  path: TranscriptionPath,
  reason: TranscriptionFailure,
): TranscriptionPath | null {
  if (reason === 'permission-denied') return null;
  return path === 'on-device' ? 'whisper' : null;
}

export type TranscriptionResult = Readonly<{
  text: string;
  /** The path that produced the text. */
  path: TranscriptionPath;
  /** True when the on-device path failed and Whisper took over. */
  fellBack: boolean;
}>;

function toTranscriptionError(error: unknown): TranscriptionError {
  return error instanceof TranscriptionError
    ? error
    : new TranscriptionError('recognizer-failed', { cause: error });
}

/**
 * Picks the path from `support`, runs it, and runs Whisper when the on-device
 * path fails mid-way. Throws the last `TranscriptionError` when nothing worked.
 */
export async function transcribeWithFallback(
  transcribers: Readonly<Record<TranscriptionPath, Transcriber>>,
  support: RecognizerSupport,
  options: TranscribeOptions,
): Promise<TranscriptionResult> {
  let path: TranscriptionPath | null = chooseTranscriptionPath(support);
  let fellBack = false;
  for (;;) {
    try {
      const text = await transcribers[path].transcribe(options);
      return { text, path, fellBack };
    } catch (error) {
      const failure = toTranscriptionError(error);
      const next = fallbackPath(path, failure.reason);
      if (next === null) throw failure;
      path = next;
      fellBack = true;
    }
  }
}
