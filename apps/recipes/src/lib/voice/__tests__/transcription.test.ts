import {
  chooseTranscriptionPath,
  fallbackPath,
  supportsDictationLocale,
  transcribeWithFallback,
  TranscriptionError,
  type TranscriptionFailure,
  type TranscriptionPath,
  type Transcriber,
} from '../transcription';

const withMx = { available: true, locales: ['en-US', 'es-MX'] };

function fake(
  path: TranscriptionPath,
  outcome: string | TranscriptionFailure | Error,
): Transcriber {
  return {
    path,
    transcribe: jest.fn(async () => {
      if (outcome instanceof Error) throw outcome;
      if (
        outcome === 'permission-denied' ||
        outcome === 'recognizer-failed' ||
        outcome === 'upload-failed'
      ) {
        throw new TranscriptionError(outcome);
      }
      return outcome;
    }),
  };
}

describe('chooseTranscriptionPath', () => {
  it('uses the device when the recognizer speaks es-MX', () => {
    expect(chooseTranscriptionPath(withMx)).toBe('on-device');
  });

  it('accepts es_MX and other letter case', () => {
    expect(supportsDictationLocale({ available: true, locales: ['ES_mx'] })).toBe(true);
  });

  it('uses Whisper when there is no recognizer', () => {
    expect(chooseTranscriptionPath({ available: false, locales: [] })).toBe('whisper');
  });

  it('uses Whisper when es-MX is missing, even with other Spanish', () => {
    expect(chooseTranscriptionPath({ available: true, locales: ['es-ES', 'en-US'] })).toBe(
      'whisper',
    );
  });
});

describe('fallbackPath', () => {
  it('falls back from the device to Whisper', () => {
    expect(fallbackPath('on-device', 'recognizer-failed')).toBe('whisper');
  });

  it('has nothing after Whisper', () => {
    expect(fallbackPath('whisper', 'upload-failed')).toBeNull();
  });

  it('never falls back when the microphone is denied', () => {
    expect(fallbackPath('on-device', 'permission-denied')).toBeNull();
    expect(fallbackPath('whisper', 'permission-denied')).toBeNull();
  });
});

describe('transcribeWithFallback', () => {
  it('returns on-device text without touching Whisper', async () => {
    const whisper = fake('whisper', 'x');
    const result = await transcribeWithFallback(
      { 'on-device': fake('on-device', 'hola'), whisper },
      withMx,
      {},
    );
    expect(result).toEqual({ text: 'hola', path: 'on-device', fellBack: false });
    expect(whisper.transcribe).not.toHaveBeenCalled();
  });

  it('goes straight to Whisper without a recognizer', async () => {
    const onDevice = fake('on-device', 'x');
    const result = await transcribeWithFallback(
      { 'on-device': onDevice, whisper: fake('whisper', 'hola') },
      { available: false, locales: [] },
      {},
    );
    expect(result).toEqual({ text: 'hola', path: 'whisper', fellBack: false });
    expect(onDevice.transcribe).not.toHaveBeenCalled();
  });

  it('falls back to Whisper when the recognizer fails mid-way', async () => {
    const result = await transcribeWithFallback(
      { 'on-device': fake('on-device', 'recognizer-failed'), whisper: fake('whisper', 'hola') },
      withMx,
      {},
    );
    expect(result).toEqual({ text: 'hola', path: 'whisper', fellBack: true });
  });

  it('treats an unknown error from the recognizer as a failure', async () => {
    const result = await transcribeWithFallback(
      { 'on-device': fake('on-device', new Error('boom')), whisper: fake('whisper', 'hola') },
      withMx,
      {},
    );
    expect(result.fellBack).toBe(true);
  });

  it('stops on a denied microphone without trying Whisper', async () => {
    const whisper = fake('whisper', 'x');
    await expect(
      transcribeWithFallback(
        { 'on-device': fake('on-device', 'permission-denied'), whisper },
        withMx,
        {},
      ),
    ).rejects.toMatchObject({ reason: 'permission-denied' });
    expect(whisper.transcribe).not.toHaveBeenCalled();
  });

  it('throws the Whisper failure when both paths fail', async () => {
    await expect(
      transcribeWithFallback(
        {
          'on-device': fake('on-device', 'recognizer-failed'),
          whisper: fake('whisper', 'upload-failed'),
        },
        withMx,
        {},
      ),
    ).rejects.toMatchObject({ reason: 'upload-failed' });
  });
});
