import {
  createOnDeviceTranscriber,
  joinSegments,
  probeRecognizerSupport,
  type SpeechEngine,
  type SpeechEngineHandlers,
} from '../on-device';

function fakeEngine(granted = true) {
  let handlers: SpeechEngineHandlers | undefined;
  const engine: SpeechEngine = {
    requestPermission: async () => granted,
    start: jest.fn(),
    stop: jest.fn(),
    subscribe: (next) => {
      handlers = next;
      return () => {
        handlers = undefined;
      };
    },
  };
  return {
    engine,
    emit: () => {
      if (!handlers) throw new Error('not subscribed');
      return handlers;
    },
    subscribed: () => handlers !== undefined,
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('joinSegments', () => {
  it('joins finished segments and the live one, skipping blanks', () => {
    expect(joinSegments(['hola', '  '], 'mundo ')).toBe('hola mundo');
    expect(joinSegments([], '')).toBe('');
  });
});

describe('createOnDeviceTranscriber', () => {
  it('rejects with permission-denied and never starts', async () => {
    const { engine } = fakeEngine(false);
    await expect(createOnDeviceTranscriber(engine).transcribe({})).rejects.toMatchObject({
      reason: 'permission-denied',
    });
    expect(engine.start).not.toHaveBeenCalled();
  });

  it('streams partial text and restarts after a segment ends', async () => {
    const { engine, emit } = fakeEngine();
    const onPartial = jest.fn();
    const controller = new AbortController();
    const done = createOnDeviceTranscriber(engine).transcribe({
      onPartial,
      signal: controller.signal,
    });
    await flush();
    emit().onResult('dos huevos', false);
    emit().onResult('dos huevos y harina', true);
    emit().onEnd();
    expect(engine.start).toHaveBeenCalledTimes(2);
    emit().onResult('mezclar', false);
    expect(onPartial).toHaveBeenLastCalledWith('dos huevos y harina mezclar');
    controller.abort();
    expect(engine.stop).toHaveBeenCalledTimes(1);
    emit().onEnd();
    await expect(done).resolves.toBe('dos huevos y harina mezclar');
  });

  it('goes on after one silent segment and ends after two', async () => {
    const { engine, emit } = fakeEngine();
    const done = createOnDeviceTranscriber(engine).transcribe({});
    await flush();
    emit().onResult('dos huevos', true);
    emit().onEnd();
    emit().onEnd();
    // One pause: still listening.
    expect(engine.start).toHaveBeenCalledTimes(3);
    emit().onEnd();
    await expect(done).resolves.toBe('dos huevos');
  });

  it('keeps the last partial when a segment ends without a final result', async () => {
    const { engine, emit, subscribed } = fakeEngine();
    const controller = new AbortController();
    const done = createOnDeviceTranscriber(engine).transcribe({ signal: controller.signal });
    await flush();
    emit().onResult('sal al gusto', false);
    controller.abort();
    emit().onEnd();
    await expect(done).resolves.toBe('sal al gusto');
    expect(subscribed()).toBe(false);
  });

  it('stops by itself at the time limit', async () => {
    jest.useFakeTimers();
    try {
      const { engine, emit } = fakeEngine();
      const done = createOnDeviceTranscriber(engine, { maxSeconds: 5 }).transcribe({});
      await jest.advanceTimersByTimeAsync(0);
      emit().onResult('hola', true);
      await jest.advanceTimersByTimeAsync(5000);
      expect(engine.stop).toHaveBeenCalledTimes(1);
      emit().onEnd();
      await expect(done).resolves.toBe('hola');
    } finally {
      jest.useRealTimers();
    }
  });

  it('ends quietly after two silent segments in a row', async () => {
    const { engine, emit } = fakeEngine();
    const done = createOnDeviceTranscriber(engine).transcribe({});
    await flush();
    emit().onError('no-speech');
    emit().onEnd();
    expect(engine.start).toHaveBeenCalledTimes(2);
    emit().onEnd();
    await expect(done).resolves.toBe('');
  });

  it('maps not-allowed to permission-denied and other errors to recognizer-failed', async () => {
    for (const [code, reason] of [
      ['not-allowed', 'permission-denied'],
      ['network', 'recognizer-failed'],
    ] as const) {
      const { engine, emit } = fakeEngine();
      const done = createOnDeviceTranscriber(engine).transcribe({});
      await flush();
      emit().onError(code);
      await expect(done).rejects.toMatchObject({ reason });
    }
  });

  it('resolves empty without starting when already aborted', async () => {
    const { engine } = fakeEngine();
    const controller = new AbortController();
    controller.abort();
    await expect(
      createOnDeviceTranscriber(engine).transcribe({ signal: controller.signal }),
    ).resolves.toBe('');
    expect(engine.start).not.toHaveBeenCalled();
  });
});

describe('probeRecognizerSupport', () => {
  it('reports no recognizer without listing locales', async () => {
    const listLocales = jest.fn();
    await expect(
      probeRecognizerSupport({ isAvailable: () => false, listLocales }),
    ).resolves.toEqual({ available: false, locales: [] });
    expect(listLocales).not.toHaveBeenCalled();
  });

  it('returns the locales, and treats a failing lookup as unavailable', async () => {
    await expect(
      probeRecognizerSupport({ isAvailable: () => true, listLocales: async () => ['es-MX'] }),
    ).resolves.toEqual({ available: true, locales: ['es-MX'] });
    await expect(
      probeRecognizerSupport({
        isAvailable: () => true,
        listLocales: async () => {
          throw new Error('x');
        },
      }),
    ).resolves.toEqual({ available: false, locales: [] });
  });
});
