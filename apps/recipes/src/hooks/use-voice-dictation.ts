import { useCallback, useEffect, useRef, useState } from 'react';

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
} from '@/lib/voice/dictation';
import { createExpoRecorderEngine } from '@/lib/voice/expo-recorder';
import { loadExpoEngine } from '@/lib/voice/load-expo-engine';
import { createOnDeviceTranscriber } from '@/lib/voice/on-device';
import { createVoiceRecorder, type RecordedAudio } from '@/lib/voice/recorder';

/** Why a dictation did not produce a draft; each has a Spanish message in `es.dictate.errors`. */
export type DictationError =
  ChefErrorKind | 'permission-denied' | 'cannot-start' | 'transcription-failed' | 'nothing_found';

export type VoiceDictation = Readonly<{
  phase: DictationPhase;
  /** Whole seconds recorded so far. */
  seconds: number;
  /** Live text while recording on-device; empty on the Whisper path. */
  liveText: string;
  /** What to play during `review`. */
  recordingUri: string | null;
  error: DictationError | null;
  start: () => void;
  /** Ends the recording and moves to `review`. */
  stop: () => void;
  /** Turns the reviewed recording into a draft; uses one import. */
  submit: (onDraft: () => void) => void;
  /** Deletes the reviewed recording. */
  discard: () => void;
}>;

/** Records one dictation and, once the user accepts it, turns it into a draft: one dictation is one import. */
export function useVoiceDictation(): VoiceDictation {
  const [phase, setPhase] = useState<DictationPhase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [liveText, setLiveText] = useState('');
  const [audio, setAudio] = useState<RecordedAudio | null>(null);
  const [error, setError] = useState<DictationError | null>(null);
  const session = useRef<DictationSession | null>(null);
  const starting = useRef(false);
  // A ref, because a second tap can come before `working` is on screen; it would spend an import.
  const submitting = useRef(false);
  // Aborted when the user leaves: a request not sent yet is cancelled, a late result is dropped.
  const visit = useRef<AbortController | null>(null);

  // Leaving also deletes the recording and frees the microphone.
  useEffect(() => {
    const controller = new AbortController();
    visit.current = controller;
    return () => {
      controller.abort();
      session.current?.discard();
      session.current = null;
    };
  }, []);

  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const ticker = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(ticker);
  }, [phase]);

  const reset = useCallback((failure: DictationError | null) => {
    session.current = null;
    setAudio(null);
    setError(failure);
    setPhase('idle');
  }, []);

  const start = useCallback(async () => {
    const signal = visit.current?.signal;
    if (starting.current || session.current !== null || !signal) return;
    starting.current = true;
    setError(null);
    setLiveText('');
    setSeconds(0);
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
            onLimit: () => session.current?.stop(),
          }),
          onDevice: createOnDeviceTranscriber(createExpoSpeechEngine()),
          upload: (recording, name) => chefClient.transcribeAudio(recording, name, signal),
          support,
        },
        { onPartial: setLiveText },
      );
      await next.start();
      if (signal.aborted) {
        next.discard(); // The user left while the permission question was open.
        return;
      }
      session.current = next;
      setPhase('recording');
      const recorded = await next.recording();
      if (session.current === next) {
        setAudio(recorded);
        setPhase('review');
      }
    } catch (failure) {
      if (!signal.aborted) reset(dictationFailure(failure));
    } finally {
      starting.current = false;
    }
  }, [reset]);

  const submit = useCallback(
    async (onDraft: () => void) => {
      const current = session.current;
      const signal = visit.current?.signal;
      if (current === null || !signal || phase !== 'review' || submitting.current) return;
      submitting.current = true;
      setPhase('working');
      let failure: DictationError | null = null;
      try {
        const text = (await current.submit()).trim();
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
        submitting.current = false;
        audio?.release();
        if (!signal.aborted) reset(failure);
      }
    },
    [phase, audio, reset],
  );

  return {
    phase,
    seconds,
    liveText,
    recordingUri: audio?.uri ?? null,
    error,
    start: () => void start(),
    stop: () => session.current?.stop(),
    submit: (onDraft) => void submit(onDraft),
    discard: () => {
      session.current?.discard();
      reset(null);
    },
  };
}
