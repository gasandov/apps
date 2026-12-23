import { MAX_VOICE_SECONDS } from '@apps/shared';
import { createVoiceRecorder, type RecordedAudio, type RecorderEngine } from '../recorder';
import { TranscriptionError } from '../transcription';

const audio: RecordedAudio = {
  blob: new Blob(['x'], { type: 'audio/mp4' }),
  name: 'dictation.m4a',
  uri: 'file:///dictation.m4a',
  release: () => undefined,
};

function setup({ granted = true, startFails = false } = {}) {
  const calls: string[] = [];
  const engine: RecorderEngine = {
    requestPermission: async () => granted,
    start: async () => {
      calls.push('start');
      if (startFails) throw new Error('busy');
    },
    stop: async () => {
      calls.push('stop');
      return audio;
    },
  };
  let fire: (() => void) | undefined;
  let delay = 0;
  const cleared: unknown[] = [];
  const timer = setTimeout(() => undefined, 0);
  const limitHits: string[] = [];
  const recorder = createVoiceRecorder(engine, {
    onLimit: () => limitHits.push('limit'),
    setTimer: (callback, ms) => {
      fire = callback;
      delay = ms;
      return timer;
    },
    clearTimer: (t) => cleared.push(t),
  });
  return { recorder, calls, limitHits, cleared, fire: () => fire?.(), delay: () => delay };
}

async function reason(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error instanceof TranscriptionError ? error.reason : undefined;
  }
  return undefined;
}

describe('createVoiceRecorder', () => {
  it('records and returns the audio on finish', async () => {
    const { recorder, calls } = setup();
    await recorder.start();
    expect(await recorder.finish()).toBe(audio);
    expect(calls).toEqual(['start', 'stop']);
  });

  it('returns the same recording when finish is called again, without stopping twice', async () => {
    const { recorder, calls } = setup();
    await recorder.start();
    const first = await recorder.finish();
    expect(await recorder.finish()).toBe(first);
    expect(calls.filter((call) => call === 'stop')).toHaveLength(1);
  });

  it('reports permission-denied and never starts the engine', async () => {
    const { recorder, calls } = setup({ granted: false });
    expect(await reason(recorder.start())).toBe('permission-denied');
    expect(calls).toEqual([]);
  });

  it('reports recognizer-failed when the engine cannot start', async () => {
    const { recorder } = setup({ startFails: true });
    expect(await reason(recorder.start())).toBe('recognizer-failed');
  });

  it('stops by itself at the 5-minute limit and says so', async () => {
    const { recorder, calls, limitHits, delay, fire } = setup();
    await recorder.start();
    expect(delay()).toBe(MAX_VOICE_SECONDS * 1000);
    fire();
    await recorder.finish();
    expect(calls).toEqual(['start', 'stop']);
    expect(limitHits).toEqual(['limit']);
  });

  it('cancels the limit timer when the user stops first', async () => {
    const { recorder, cleared } = setup();
    await recorder.start();
    await recorder.finish();
    expect(cleared).toHaveLength(1);
  });

  it('rejects finish when it was never started', async () => {
    const { recorder } = setup();
    await expect(recorder.finish()).rejects.toThrow();
  });

  it('announces the limit before it stops, so the recognizer ends first', async () => {
    const { recorder, calls, limitHits, fire } = setup();
    await recorder.start();
    fire();
    expect(limitHits).toEqual(['limit']);
    expect(await recorder.finish()).toBe(audio);
    expect(calls).toEqual(['start', 'stop']);
  });
});
