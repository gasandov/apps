import { TranscriptionError, type RecognizerSupport, type Transcriber } from './transcription';
import { MAX_VOICE_SECONDS } from '@apps/shared';

/** Stops a segment that ended twice in a row with nothing said, so silence cannot loop forever. */
const MAX_EMPTY_SEGMENTS = 2;

/** Errors that only mean "this segment heard nothing"; the dictation goes on or ends quietly. */
const QUIET_ERRORS: ReadonlySet<string> = new Set(['no-speech', 'speech-timeout', 'aborted']);

export type SpeechEngineHandlers = Readonly<{
  /** `text` is the whole transcript of the current segment so far. */
  onResult: (text: string, isFinal: boolean) => void;
  onEnd: () => void;
  /** `code` is the platform's error code, such as `not-allowed` or `network`. */
  onError: (code: string) => void;
}>;

/** The small part of the speech library the dictation needs; the real one is `createExpoSpeechEngine`. */
export type SpeechEngine = Readonly<{
  /** Resolves false when the microphone or speech permission is refused. */
  requestPermission: () => Promise<boolean>;
  /** Starts one recognition segment. */
  start: () => void;
  /** Asks the segment to finish; it still ends with a final result and `onEnd`. */
  stop: () => void;
  subscribe: (handlers: SpeechEngineHandlers) => () => void;
}>;

/** Joins finished segments and the one still being spoken into a single text. */
export function joinSegments(segments: readonly string[], current: string): string {
  return [...segments, current]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(' ');
}

export type OnDeviceOptions = Readonly<{
  /** Recording limit; defaults to the shared 5 minutes. */
  maxSeconds?: number;
}>;

/**
 * The on-device `Transcriber`. Platform recognizers end a segment after a pause
 * or about a minute, so this restarts them until the user stops (abort signal)
 * or the limit is reached, and joins every segment into one transcript.
 */
export function createOnDeviceTranscriber(
  engine: SpeechEngine,
  { maxSeconds = MAX_VOICE_SECONDS }: OnDeviceOptions = {},
): Transcriber {
  return {
    path: 'on-device',
    transcribe: async ({ onPartial, signal }) => {
      if (!(await engine.requestPermission())) {
        throw new TranscriptionError('permission-denied');
      }
      return new Promise<string>((resolve, reject) => {
        const finished: string[] = [];
        let current = '';
        let finishing = false;
        let heard = false;
        let emptySegments = 0;
        let unsubscribe: () => void = () => {};
        let timer: ReturnType<typeof setTimeout> | undefined;

        const cleanup = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', finish);
          unsubscribe();
        };
        const commitCurrent = () => {
          if (current.trim().length > 0) {
            finished.push(current);
            heard = true;
          }
          current = '';
        };
        // "Stop" from the user, the time limit or silence: let the segment end, then resolve.
        function finish() {
          if (finishing) return;
          finishing = true;
          engine.stop();
        }
        const fail = (error: TranscriptionError) => {
          cleanup();
          reject(error);
        };

        unsubscribe = engine.subscribe({
          onResult: (text, isFinal) => {
            current = text;
            if (isFinal) commitCurrent();
            onPartial?.(joinSegments(finished, current));
          },
          onEnd: () => {
            commitCurrent();
            // Counted once per segment: a final result has already committed its text.
            emptySegments = heard ? 0 : emptySegments + 1;
            heard = false;
            if (finishing || emptySegments >= MAX_EMPTY_SEGMENTS) {
              cleanup();
              resolve(joinSegments(finished, ''));
              return;
            }
            engine.start();
          },
          onError: (code) => {
            if (QUIET_ERRORS.has(code)) return;
            fail(
              new TranscriptionError(
                code === 'not-allowed' ? 'permission-denied' : 'recognizer-failed',
              ),
            );
          },
        });

        if (signal?.aborted) {
          cleanup();
          resolve('');
          return;
        }
        signal?.addEventListener('abort', finish, { once: true });
        timer = setTimeout(finish, maxSeconds * 1000);
        engine.start();
      });
    },
  };
}

/** What `chooseTranscriptionPath` needs; `locales` come from the platform, or are assumed on the web. */
export type SupportProbe = Readonly<{
  isAvailable: () => boolean;
  listLocales: () => Promise<readonly string[]>;
}>;

export async function probeRecognizerSupport(probe: SupportProbe): Promise<RecognizerSupport> {
  if (!probe.isAvailable()) return { available: false, locales: [] };
  try {
    return { available: true, locales: await probe.listLocales() };
  } catch {
    return { available: false, locales: [] };
  }
}
