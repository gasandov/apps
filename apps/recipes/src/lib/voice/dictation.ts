import type { RecordedAudio, VoiceRecorder } from './recorder';
import {
  TranscriptionError,
  transcribeWithFallback,
  type RecognizerSupport,
  type Transcriber,
} from './transcription';
import { createWhisperTranscriber } from './whisper-transcriber';

/** Where a dictation is; `idle` before it starts and after it ends, well or badly. */
export type DictationPhase = 'idle' | 'recording' | 'review' | 'working';

/** Why a dictation did not produce text; each has a Spanish message in `es.dictate.errors`. */
export type DictationFailure = 'permission-denied' | 'transcription-failed';

export type DictationDeps = Readonly<{
  recorder: VoiceRecorder;
  /** The on-device recognizer (V4). */
  onDevice: Transcriber;
  /** Uploads the accepted recording to POST /import/transcribe and returns the text (V5). */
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
  /**
   * Resolves with the audio once recording ends: stopped, at its limit, or after
   * a silence. Rejects when dictation fails before that.
   */
  recording: () => Promise<RecordedAudio>;
  /** The user accepted the recording: resolves with its transcript, or rejects with a `TranscriptionError`. */
  submit: () => Promise<string>;
  /** Stops and deletes the recording. Before `submit`, nothing is uploaded. */
  discard: () => void;
}>;

/**
 * One dictation: the recorder runs for the whole time, so when the on-device
 * recognizer fails the same audio goes to Whisper without asking the user to
 * repeat. Nothing is uploaded until `submit`.
 */
export function createDictationSession(
  { recorder, onDevice, upload, support }: DictationDeps,
  { onPartial }: DictationHandlers = {},
): DictationSession {
  const stopRequest = new AbortController();
  let transcript: Promise<string> | undefined;
  let recording: Promise<RecordedAudio> | undefined;

  const stopped = new Promise<void>((resolve) => {
    stopRequest.signal.addEventListener('abort', () => resolve(), { once: true });
  });
  let accept: () => void = () => undefined;
  let refuse: (reason: Error) => void = () => undefined;
  const accepted = new Promise<void>((resolve, reject) => {
    accept = resolve;
    refuse = reject;
  });
  // Read through the transcript; this keeps a discard from being "unhandled".
  accepted.catch(() => undefined);
  const whisper = createWhisperTranscriber({
    getRecording: async () => {
      await accepted;
      return recorder.finish();
    },
    upload,
  });

  function deleteRecording() {
    recorder.finish().then(
      (audio) => audio.release(),
      () => undefined,
    );
  }

  async function untilEnded(text: Promise<string>): Promise<RecordedAudio> {
    try {
      // On-device recognition ends by itself after a silence.
      await Promise.race([stopped, text]);
    } catch (error) {
      deleteRecording();
      throw error;
    }
    return recorder.finish();
  }

  return {
    async start() {
      await recorder.start();
      transcript = transcribeWithFallback({ 'on-device': onDevice, whisper }, support, {
        onPartial,
        signal: stopRequest.signal,
      }).then(({ text }) => text);
      recording = untilEnded(transcript);
      // Failures are read through `submit` and `recording`; this keeps early ones from being "unhandled".
      transcript.catch(() => undefined);
      recording.catch(() => undefined);
    },
    stop: () => stopRequest.abort(),
    recording: () => recording ?? Promise.reject(new Error('The dictation was never started')),
    submit() {
      stopRequest.abort();
      accept();
      return transcript ?? Promise.reject(new Error('The dictation was never started'));
    },
    discard() {
      refuse(new Error('The dictation was discarded'));
      stopRequest.abort();
      deleteRecording();
    },
  };
}

/** Maps what went wrong to the message the user sees. */
export function dictationFailure(error: unknown): DictationFailure {
  return error instanceof TranscriptionError && error.reason === 'permission-denied'
    ? 'permission-denied'
    : 'transcription-failed';
}
