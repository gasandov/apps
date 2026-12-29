import { MAX_VOICE_SECONDS } from '@apps/shared';
import { act } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ImportResult } from '@/lib/chef/types';
import { takeImportedDraft } from '@/lib/import/import-handoff';
import { createExpoRecorderEngine } from '@/lib/voice/expo-recorder';
import { loadExpoEngine } from '@/lib/voice/load-expo-engine';
import { renderHook } from '@/test-utils/render-hook';

import { useVoiceDictation } from '../use-voice-dictation';

jest.mock('@/lib/chef/chef-client', () => ({
  chefClient: { transcribeAudio: jest.fn(), importText: jest.fn() },
}));
jest.mock('@/lib/voice/expo-recorder', () => ({ createExpoRecorderEngine: jest.fn() }));
// No recognizer on this device, so the recording goes to Whisper: the path with two bot checks.
jest.mock('@/lib/voice/load-expo-engine', () => ({
  loadExpoEngine: jest.fn(async () => ({
    createExpoSpeechEngine: () => ({}),
    probeExpoRecognizerSupport: async () => ({ available: false, locales: [] }),
  })),
}));

const DRAFT: ImportResult = {
  status: 'complete',
  draft: {
    title: 'Sopa',
    servings: null,
    prepMinutes: null,
    cookMinutes: null,
    ingredients: [],
    steps: ['Cocer'],
    notes: '',
  },
  missing: [],
};

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return {
    promise,
    resolve: (value: T) => act(async () => resolve(value)),
    reject: (reason: Error) => act(async () => reject(reason)),
  };
}

/** A screen that uses the hook; the test decides when the user allows the microphone and the API answers. */
async function setup() {
  const permission = deferred<boolean>();
  const transcript = deferred<string>();
  const draft = deferred<ImportResult>();
  const release = jest.fn();
  const engine = {
    requestPermission: jest.fn(() => permission.promise),
    start: jest.fn(async () => undefined),
    stop: jest.fn(async () => ({
      blob: new Blob(['x'], { type: 'audio/webm' }),
      name: 'd.webm',
      uri: 'blob:d',
      release,
    })),
  };
  jest.mocked(createExpoRecorderEngine).mockReturnValue(engine);
  const transcribe = jest.mocked(chefClient.transcribeAudio).mockReturnValue(transcript.promise);
  const importText = jest.mocked(chefClient.importText).mockReturnValue(draft.promise);
  const { current, unmount } = await renderHook(useVoiceDictation);
  const onDraft = jest.fn();
  await act(async () => current().start());

  const record = () => permission.resolve(true);
  async function review() {
    await record();
    await act(async () => current().stop());
  }
  async function send() {
    await review();
    await act(async () => current().submit(onDraft));
  }
  async function build() {
    await send();
    await transcript.resolve('sopa de fideo');
  }
  return {
    current,
    leave: unmount,
    engine,
    release,
    transcribe,
    importText,
    onDraft,
    permission,
    transcript,
    draft,
    record,
    review,
    send,
    build,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  takeImportedDraft();
});

describe('useVoiceDictation', () => {
  it('hands over the draft of an accepted recording', async () => {
    const { current, build, draft, onDraft, release } = await setup();
    await build();
    expect(current().phase).toBe('working');
    await draft.resolve(DRAFT);
    expect(onDraft).toHaveBeenCalledTimes(1);
    expect(takeImportedDraft()?.draft.title).toBe('Sopa');
    expect(release).toHaveBeenCalled();
  });

  it('sends a recording once, however many taps', async () => {
    const { current, review, transcribe, transcript, importText } = await setup();
    await review();
    const { submit } = current();
    await act(async () => {
      submit(jest.fn());
      submit(jest.fn());
    });
    await transcript.resolve('sopa de fideo');
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(importText).toHaveBeenCalledTimes(1);
  });

  it("doesn't blame the audio when the speech library is missing", async () => {
    jest.mocked(loadExpoEngine).mockRejectedValueOnce(new Error('Not in Expo Go'));
    const { current } = await setup();
    expect(current()).toMatchObject({ phase: 'idle', error: 'cannot-start' });
  });

  it('has nothing left to lose after an error', async () => {
    const { current, build, draft, release } = await setup();
    await build();
    await draft.reject(new ChefApiError('daily_limit'));
    expect(current()).toMatchObject({ phase: 'idle', error: 'daily_limit', recordingUri: null });
    expect(release).toHaveBeenCalled();
  });
});

describe('a recording', () => {
  it('starts once, however many taps, also while the microphone is asked for', async () => {
    const { current, record, engine, leave } = await setup();
    await act(async () => {
      current().start();
      current().start();
    });
    await record();
    await act(async () => current().start());
    expect(engine.requestPermission).toHaveBeenCalledTimes(1);
    expect(engine.start).toHaveBeenCalledTimes(1);
    await leave(); // Or its timer goes on.
  });

  it('is kept for its review if it is started again by mistake', async () => {
    const { current, review, engine, release } = await setup();
    await review();
    await act(async () => current().start());
    expect(current()).toMatchObject({ phase: 'review', recordingUri: 'blob:d' });
    expect(engine.start).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
  });

  it('is kept for its review when it reaches the limit, with its seconds', async () => {
    jest.useFakeTimers();
    try {
      const { current, record, release } = await setup();
      await record();
      await act(() => jest.advanceTimersByTimeAsync(3000));
      expect(current()).toMatchObject({ phase: 'recording', seconds: 3 });
      await act(() => jest.advanceTimersByTimeAsync(MAX_VOICE_SECONDS * 1000));
      expect(current()).toMatchObject({ phase: 'review', recordingUri: 'blob:d' });
      const { seconds } = current();
      await act(() => jest.advanceTimersByTimeAsync(5000));
      expect(current().seconds).toBe(seconds);
      expect(release).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('ends in nothing if it is deleted while it is made', async () => {
    const { current, record, release } = await setup();
    await record();
    await act(async () => current().discard());
    expect(current()).toMatchObject({ phase: 'idle', recordingUri: null, error: null });
    expect(release).toHaveBeenCalled();
  });

  it('can be made again from zero after it is deleted', async () => {
    const { current, review, engine, release, leave } = await setup();
    await review();
    await act(async () => current().discard());
    expect(current()).toMatchObject({ phase: 'idle', recordingUri: null, error: null });
    expect(release).toHaveBeenCalled();
    await act(async () => current().start());
    expect(current()).toMatchObject({ phase: 'recording', seconds: 0 });
    expect(engine.start).toHaveBeenCalledTimes(2);
    await leave();
  });

  it('can be made again after the microphone was refused', async () => {
    const { current, permission, engine, leave } = await setup();
    await permission.resolve(false);
    expect(current()).toMatchObject({ phase: 'idle', error: 'permission-denied' });
    engine.requestPermission.mockResolvedValueOnce(true);
    await act(async () => current().start());
    expect(current()).toMatchObject({ phase: 'recording', error: null });
    await leave();
  });
});

describe('leaving a dictation', () => {
  it("doesn't ask for the microphone after leaving", async () => {
    const engine = await loadExpoEngine();
    const support = deferred<Awaited<ReturnType<typeof engine.probeExpoRecognizerSupport>>>();
    const probe = { ...engine, probeExpoRecognizerSupport: () => support.promise };
    jest.mocked(loadExpoEngine).mockResolvedValueOnce(probe);
    const { leave, engine: recorder } = await setup();
    await leave();
    await support.resolve({ available: false, locales: [] });
    expect(recorder.requestPermission).not.toHaveBeenCalled();
  });

  it('frees the microphone if it is allowed after leaving', async () => {
    const { leave, permission, engine, release } = await setup();
    await leave();
    await permission.resolve(true);
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalled();
  });

  it('stops and deletes the recording', async () => {
    const { current, leave, record, engine, release, transcribe } = await setup();
    await record();
    expect(current().phase).toBe('recording');
    await leave();
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('deletes a recording under review without uploading it', async () => {
    const { current, leave, review, release, transcribe } = await setup();
    await review();
    expect(current().phase).toBe('review');
    await leave();
    expect(release).toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('cancels the upload, and imports nothing if its text still arrives', async () => {
    const { leave, send, transcript, transcribe, importText } = await setup();
    await send();
    const signal = transcribe.mock.lastCall?.[2];
    expect(signal?.aborted).toBe(false);
    await leave();
    expect(signal?.aborted).toBe(true);
    await transcript.resolve('sopa de fideo');
    expect(importText).not.toHaveBeenCalled();
  });

  it('cancels the import during its bot check, and drops a late draft', async () => {
    const { leave, build, draft, importText, onDraft } = await setup();
    await build();
    const signal = importText.mock.lastCall?.[2];
    expect(signal?.aborted).toBe(false);
    await leave();
    expect(signal?.aborted).toBe(true);
    await draft.resolve(DRAFT);
    expect(onDraft).not.toHaveBeenCalled();
    expect(takeImportedDraft()).toBeUndefined();
  });
});
