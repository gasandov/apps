import type { RecordedAudio, VoiceRecorder } from './recorder';
import {
  TranscriptionError,
  transcribeWithFallback,
  type RecognizerSupport,
  type Transcriber,
} from './transcription';
import { createWhisperTranscriber } from './whisper-transcriber';

/** Why a dictation did not produce text; each has a Spanish message in `es.dictate.errors`. */
export type DictationFailure = 'permission-denied' | 'transcription-failed';

export type DictationDeps = Readonly<{
  recorder: VoiceRecorder;
  /** The on-device recognizer (V4). */
  onDevice: Transcriber;
  /** Uploads the recording to POST /import/transcribe and returns the text (V5). */
  upload: (audio: Blob, name: string) => Promise<string>;
  /** Whether the device can dictate in es-MX; decides the first path. */
  support: RecognizerSupport;
}>;

export type DictationHandlers = Readonly<{
  /** Live text; only on-device dictation reports it. */
  onPartial?: (text: string) => void;
}>;

export type DictationSession = Readonly<{
  /** Starts recording (and on-device recognition). Rejects with `permission-denied` when the microphone is refused. */
  start: () => Promise<void>;
  /** The user pressed stop, or the recording hit its limit. Safe to call more than once. */
  stop: () => void;
  /** Resolves with the transcript once stopped; rejects with a `TranscriptionError`. */
  result: () => Promise<string>;
}>;

/**
 * One dictation: the recorder runs for the whole time, so when the on-device
 * recognizer fails the same audio goes to Whisper without asking the user to
 * repeat. Whisper waits for "stop" before it takes the recording.
 */
export function createDictationSession(
  { recorder, onDevice, upload, support }: DictationDeps,
  { onPartial }: DictationHandlers = {},
): DictationSession {
  const stopRequest = new AbortController();
  let transcript: Promise<string> | undefined;

  const stopped = new Promise<void>((resolve) => {
    stopRequest.signal.addEventListener('abort', () => resolve(), { once: true });
  });
  const whisper = createWhisperTranscriber({
    getRecording: async (): Promise<RecordedAudio> => {
      await stopped;
      return recorder.finish();
    },
    upload,
  });

  return {
    async start() {
      await recorder.start();
      transcript = transcribeWithFallback({ 'on-device': onDevice, whisper }, support, {
        onPartial,
        signal: stopRequest.signal,
      }).then(async ({ text }) => {
        // On-device text can arrive while the recorder still runs; release the microphone.
        await recorder.finish().catch(() => undefined);
        return text;
      });
      // Failures are read through `result`; this keeps an early failure from being "unhandled".
      transcript.catch(() => undefined);
    },
    stop: () => stopRequest.abort(),
    result: () => transcript ?? Promise.reject(new Error('The dictation was never started')),
  };
}

/** Maps what went wrong to the message the user sees. */
export function dictationFailure(error: unknown): DictationFailure {
  return error instanceof TranscriptionError && error.reason === 'permission-denied'
    ? 'permission-denied'
    : 'transcription-failed';
}
