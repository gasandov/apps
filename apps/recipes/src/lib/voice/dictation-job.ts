import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind } from '@/lib/chef/types';
import { recipeDraftFromImport } from '@/lib/import/draft-from-import';
import { setImportedDraft } from '@/lib/import/import-handoff';

import {
  createDictationSession,
  dictationFailure,
  type DictationPhase,
  type DictationSession,
} from './dictation';
import { createExpoRecorderEngine } from './expo-recorder';
import { loadExpoEngine } from './load-expo-engine';
import { createOnDeviceTranscriber } from './on-device';
import { createVoiceRecorder, type RecordedAudio } from './recorder';

/** Why a dictation did not produce a draft; each has a Spanish message in `es.dictate.errors`. */
export type DictationError =
  ChefErrorKind | 'permission-denied' | 'cannot-start' | 'transcription-failed' | 'nothing_found';

export type DictationState = Readonly<{
  phase: DictationPhase;
  /** Whole seconds recorded so far. */
  seconds: number;
  /** Live text while recording on-device; empty on the Whisper path. */
  liveText: string;
  /** What to play during `review`. */
  audio: RecordedAudio | null;
  error: DictationError | null;
}>;

/**
 * Records one dictation at a time. It is outside React because a second tap can come before the
 * phase is on screen: it would record twice, or spend an import.
 */
export function createDictationJob() {
  const watchers = new Set<() => void>();
  let state: DictationState = { phase: 'idle', seconds: 0, liveText: '', audio: null, error: null };
  let session: DictationSession | undefined;
  /** From the tap until the recording ends, the permission question included. */
  let isStarting = false;
  // Aborted when the user leaves: a request not sent yet is cancelled, a late result is dropped.
  let visit: AbortController | undefined;

  function setState(changes: Partial<DictationState>) {
    state = { ...state, ...changes };
    watchers.forEach((watcher) => watcher());
  }

  function reset(error: DictationError | null) {
    session = undefined;
    setState({ phase: 'idle', audio: null, error });
  }

  async function start() {
    if (isStarting || session || !visit) return;
    const { signal } = visit;
    isStarting = true;
    setState({ error: null, liveText: '', seconds: 0 });
    try {
      const engine = await loadExpoEngine().catch(() => undefined);
      if (!engine) {
        if (!signal.aborted) reset('cannot-start');
        return;
      }
      const { createExpoSpeechEngine, probeExpoRecognizerSupport } = engine;
      const support = await probeExpoRecognizerSupport();
      if (signal.aborted) return; // The user left: don't ask for the microphone.
      const next = createDictationSession(
        {
          recorder: createVoiceRecorder(createExpoRecorderEngine(), {
            onLimit: () => session?.stop(),
          }),
          onDevice: createOnDeviceTranscriber(createExpoSpeechEngine()),
          upload: (recording, name) => chefClient.transcribeAudio(recording, name, signal),
          support,
        },
        { onPartial: (liveText) => setState({ liveText }) },
      );
      await next.start();
      if (signal.aborted) {
        next.discard(); // The user left while the permission question was open.
        return;
      }
      session = next;
      setState({ phase: 'recording' });
      const audio = await next.recording();
      if (session === next) setState({ audio, phase: 'review' });
    } catch (failure) {
      if (!signal.aborted) reset(dictationFailure(failure));
    } finally {
      isStarting = false;
    }
  }

  async function submit(onDraft: () => void) {
    const { phase, audio } = state;
    if (!session || !visit || phase !== 'review') return;
    const { signal } = visit;
    setState({ phase: 'working' });
    let failure: DictationError | null = null;
    try {
      const text = (await session.submit()).trim();
      // The user left, or said nothing: no import is used.
      if (signal.aborted) return;
      const result = text === '' ? undefined : await chefClient.importText('', text, signal);
      if (signal.aborted) return;
      if (result === undefined || result.status === 'none') {
        failure = 'nothing_found';
      } else {
        setImportedDraft({
          draft: recipeDraftFromImport(result.draft, ''),
          missing: result.missing,
          sourceType: 'voice',
        });
        onDraft();
      }
    } catch (caught) {
      failure = caught instanceof ChefApiError ? caught.kind : dictationFailure(caught);
    } finally {
      audio?.release();
      if (!signal.aborted) reset(failure);
    }
  }

  return {
    /** The same object until something changes. */
    getState: () => state,
    watch(watcher: () => void) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    /** While its screen is mounted. Leaving deletes the recording and frees the microphone. */
    open() {
      const controller = new AbortController();
      visit = controller;
      return () => {
        controller.abort();
        session?.discard();
        session = undefined;
      };
    },
    start: () => void start(),
    /** For each second of the recording. */
    tick: () => setState({ seconds: state.seconds + 1 }),
    /** Ends the recording and moves to `review`. */
    stop: () => session?.stop(),
    /** Turns the reviewed recording into a draft; uses one import. */
    submit: (onDraft: () => void) => void submit(onDraft),
    /** Deletes the reviewed recording. */
    discard() {
      session?.discard();
      reset(null);
    },
  };
}
