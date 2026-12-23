import { fileProblem } from '@/lib/import/import-file';
import { TranscriptionError, type Transcriber } from './transcription';
import type { RecordedAudio } from './recorder';

/** The part of a recording that is uploaded. */
type WhisperRecording = Pick<RecordedAudio, 'blob' | 'name'>;

export type WhisperTranscriberDeps = Readonly<{
  /** Stops the recorder (if needed) and returns the audio; see `VoiceRecorder.finish`. */
  getRecording: () => Promise<WhisperRecording>;
  /** Uploads the audio to POST /import/transcribe and returns the text. */
  upload: (audio: Blob, name: string) => Promise<string>;
}>;

/** Browsers add codec parameters (`audio/webm;codecs=opus`); the API only looks at the base type. */
function baseType(type: string): string {
  return (type.split(';')[0] ?? '').trim().toLowerCase();
}

/**
 * The Whisper path of the `Transcriber` interface: the recording is uploaded when
 * `getRecording` resolves, whether the user stopped it or on-device dictation failed.
 */
export function createWhisperTranscriber({
  getRecording,
  upload,
}: WhisperTranscriberDeps): Transcriber {
  return {
    path: 'whisper',
    async transcribe() {
      let recording: WhisperRecording;
      try {
        recording = await getRecording();
      } catch (error) {
        throw new TranscriptionError('recognizer-failed', { cause: error });
      }
      // The same checks the API makes, so a bad file fails here without using the network.
      if (fileProblem('audio', baseType(recording.blob.type), recording.blob.size) !== undefined) {
        throw new TranscriptionError('upload-failed');
      }
      try {
        return (await upload(recording.blob, recording.name)).trim();
      } catch (error) {
        throw new TranscriptionError('upload-failed', { cause: error });
      }
    },
  };
}
