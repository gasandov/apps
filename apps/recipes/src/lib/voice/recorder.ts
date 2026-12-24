import { MAX_VOICE_SECONDS } from '@apps/shared';
import { TranscriptionError } from './transcription';

/** A finished recording, kept only until it is sent or deleted. */
export type RecordedAudio = Readonly<{
  blob: Blob;
  /** Where a player can read it. */
  uri: string;
  /** Deletes what `uri` points to; call it when the recording is no longer needed. */
  release: () => void;
  /** File name sent with the upload; its extension matches the format. */
  name: string;
}>;

/** What the recorder needs from the platform; the expo-audio adapter implements it. */
export type RecorderEngine = Readonly<{
  /** Asks for the microphone; false when the user said no. */
  requestPermission: () => Promise<boolean>;
  start: () => Promise<void>;
  stop: () => Promise<RecordedAudio>;
}>;

type Timer = ReturnType<typeof setTimeout>;

export type VoiceRecorderOptions = Readonly<{
  maxSeconds?: number;
  /** Called when the recording stops by itself at the limit, just before it does. */
  onLimit?: () => void;
  setTimer?: (callback: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
}>;

export type VoiceRecorder = Readonly<{
  /** Starts recording; rejects with `permission-denied` when the microphone is refused. */
  start: () => Promise<void>;
  /**
   * Stops (if still recording) and resolves with the audio. Safe to call again: the
   * same recording comes back, so the Whisper fallback can use audio kept while
   * on-device dictation ran.
   */
  finish: () => Promise<RecordedAudio>;
}>;

/** Records up to `maxSeconds` (5 minutes by default) and stops by itself at the limit. */
export function createVoiceRecorder(
  engine: RecorderEngine,
  {
    maxSeconds = MAX_VOICE_SECONDS,
    onLimit,
    setTimer = (callback, ms) => setTimeout(callback, ms),
    clearTimer = clearTimeout,
  }: VoiceRecorderOptions = {},
): VoiceRecorder {
  let started = false;
  let timer: Timer | undefined;
  let result: Promise<RecordedAudio> | undefined;

  function finish(): Promise<RecordedAudio> {
    if (!started) return Promise.reject(new Error('The recorder was never started'));
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    result ??= engine.stop();
    return result;
  }

  return {
    async start() {
      if (started) return;
      if (!(await engine.requestPermission())) throw new TranscriptionError('permission-denied');
      try {
        await engine.start();
      } catch (error) {
        throw new TranscriptionError('recognizer-failed', { cause: error });
      }
      started = true;
      timer = setTimer(() => {
        timer = undefined;
        // First, as when the user stops: the recognizer must end before the audio mode changes.
        onLimit?.();
        finish().catch(() => undefined); // Read by whoever calls `finish` next.
      }, maxSeconds * 1000);
    },
    finish,
  };
}
