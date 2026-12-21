import { MAX_IMPORT_AUDIO_BYTES } from '@apps/shared';
import { transcribeWithFallback, TranscriptionError, type Transcriber } from '../transcription';
import { createWhisperTranscriber } from '../whisper-transcriber';

function recording(type = 'audio/mp4', size = 10) {
  return { blob: new Blob([new Uint8Array(size)], { type }), name: 'dictation.m4a' };
}

async function reason(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error instanceof TranscriptionError ? error.reason : undefined;
  }
  return undefined;
}

describe('createWhisperTranscriber', () => {
  it('uploads the recording and returns the trimmed text', async () => {
    const uploads: string[] = [];
    const transcriber = createWhisperTranscriber({
      getRecording: async () => recording(),
      upload: async (_blob, name) => {
        uploads.push(name);
        return ' mezcla la harina \n';
      },
    });
    expect(transcriber.path).toBe('whisper');
    expect(await transcriber.transcribe({})).toBe('mezcla la harina');
    expect(uploads).toEqual(['dictation.m4a']);
  });

  it('accepts a web recording with codec parameters', async () => {
    const transcriber = createWhisperTranscriber({
      getRecording: async () => recording('audio/webm;codecs=opus'),
      upload: async () => 'hola',
    });
    expect(await transcriber.transcribe({})).toBe('hola');
  });

  it('does not upload a file the API would refuse', async () => {
    let uploaded = false;
    const upload = async () => {
      uploaded = true;
      return '';
    };
    const wrongType = createWhisperTranscriber({
      getRecording: async () => recording('video/ogg'),
      upload,
    });
    const tooBig = createWhisperTranscriber({
      getRecording: async () => recording('audio/mp4', MAX_IMPORT_AUDIO_BYTES + 1),
      upload,
    });
    expect(await reason(wrongType.transcribe({}))).toBe('upload-failed');
    expect(await reason(tooBig.transcribe({}))).toBe('upload-failed');
    expect(uploaded).toBe(false);
  });

  it('maps a failed upload to upload-failed and a missing recording to recognizer-failed', async () => {
    const offline = createWhisperTranscriber({
      getRecording: async () => recording(),
      upload: async () => {
        throw new Error('offline');
      },
    });
    const missing = createWhisperTranscriber({
      getRecording: async () => {
        throw new Error('never started');
      },
      upload: async () => 'x',
    });
    expect(await reason(offline.transcribe({}))).toBe('upload-failed');
    expect(await reason(missing.transcribe({}))).toBe('recognizer-failed');
  });

  it('takes over from a failed on-device run using the audio kept during it', async () => {
    let stops = 0;
    const whisper = createWhisperTranscriber({
      getRecording: async () => {
        stops += 1;
        return recording();
      },
      upload: async () => 'tres huevos',
    });
    const onDevice: Transcriber = {
      path: 'on-device',
      transcribe: async () => {
        throw new TranscriptionError('recognizer-failed');
      },
    };
    const result = await transcribeWithFallback(
      { 'on-device': onDevice, whisper },
      { available: true, locales: ['es-MX'] },
      {},
    );
    expect(result).toEqual({ text: 'tres huevos', path: 'whisper', fellBack: true });
    expect(stops).toBe(1);
  });
});
