import { createDictationSession, dictationFailure } from '../dictation';
import type { RecordedAudio, VoiceRecorder } from '../recorder';
import { TranscriptionError, type Transcriber } from '../transcription';

const release = jest.fn();
const audio: RecordedAudio = {
  blob: new Blob(['x'], { type: 'audio/mp4' }),
  name: 'd.m4a',
  uri: 'file:///d.m4a',
  release,
};
beforeEach(() => release.mockClear());
const es = { available: true, locales: ['es-MX'] };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup({
  support = es,
  onDevice = async () => 'hola',
  denied = false,
}: {
  support?: typeof es;
  onDevice?: Transcriber['transcribe'];
  denied?: boolean;
} = {}) {
  const recorder: VoiceRecorder = {
    start: jest.fn(async () => {
      if (denied) throw new TranscriptionError('permission-denied');
    }),
    finish: jest.fn(async () => audio),
  };
  const upload = jest.fn(async () => ' de whisper ');
  const session = createDictationSession({
    recorder,
    onDevice: { path: 'on-device', transcribe: onDevice },
    upload,
    support,
  });
  return { recorder, upload, session };
}

describe('createDictationSession', () => {
  it('uses the on-device text and never uploads', async () => {
    const { session, recorder, upload } = setup();
    await session.start();
    // The recognizer ended by itself (silence): the recording ends too.
    expect(await session.recording()).toBe(audio);
    expect(recorder.finish).toHaveBeenCalled();
    expect(await session.submit()).toBe('hola');
    expect(upload).not.toHaveBeenCalled();
  });

  it('falls back to Whisper with the recording kept while on-device ran', async () => {
    const { session, recorder, upload } = setup({
      onDevice: async () => {
        throw new TranscriptionError('recognizer-failed');
      },
    });
    await session.start();
    await flush();
    // Still recording: Whisper waits for the user to stop and send.
    expect(recorder.finish).not.toHaveBeenCalled();
    session.stop();
    expect(await session.recording()).toBe(audio);
    await flush();
    expect(upload).not.toHaveBeenCalled();
    expect(await session.submit()).toBe('de whisper');
    expect(upload).toHaveBeenCalledWith(audio.blob, audio.name);
  });

  it('goes straight to Whisper when the device cannot dictate in es-MX, once sent', async () => {
    const { session, upload } = setup({ support: { available: false, locales: [] } });
    await session.start();
    await flush();
    expect(upload).not.toHaveBeenCalled();
    session.stop();
    session.stop();
    expect(await session.recording()).toBe(audio);
    await flush();
    expect(upload).not.toHaveBeenCalled();
    expect(await session.submit()).toBe('de whisper');
  });

  it('rejects start when the microphone is denied', async () => {
    const { session } = setup({ denied: true });
    await expect(session.start()).rejects.toMatchObject({ reason: 'permission-denied' });
  });

  it('passes a denied speech permission through without trying Whisper', async () => {
    const { session, upload } = setup({
      onDevice: async () => {
        throw new TranscriptionError('permission-denied');
      },
    });
    await session.start();
    await expect(session.recording()).rejects.toMatchObject({ reason: 'permission-denied' });
    expect(upload).not.toHaveBeenCalled();
    await flush();
    expect(release).toHaveBeenCalled();
  });

  it('deletes a discarded recording without uploading it', async () => {
    const { session, recorder, upload } = setup({ support: { available: false, locales: [] } });
    await session.start();
    session.stop();
    await session.recording();
    session.discard();
    await flush();
    expect(release).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
    expect(recorder.finish).toHaveBeenCalled();
  });

  it('stops the microphone when discarded while recording', async () => {
    const { session, recorder, upload } = setup({ support: { available: false, locales: [] } });
    await session.start();
    session.discard();
    await flush();
    expect(recorder.finish).toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it('refuses a recording or a transcript before start', async () => {
    await expect(setup().session.recording()).rejects.toThrow('never started');
    await expect(setup().session.submit()).rejects.toThrow('never started');
  });
});

describe('dictationFailure', () => {
  it('separates denied permission from every other failure', () => {
    expect(dictationFailure(new TranscriptionError('permission-denied'))).toBe('permission-denied');
    expect(dictationFailure(new TranscriptionError('upload-failed'))).toBe('transcription-failed');
    expect(dictationFailure(new Error('x'))).toBe('transcription-failed');
  });
});
