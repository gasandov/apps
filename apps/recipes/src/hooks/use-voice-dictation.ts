import { useCallback, useEffect, useRef, useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind } from '@/lib/chef/types';
import { recipeDraftFromImport } from '@/lib/import/draft-from-import';
import { setImportedDraft } from '@/lib/import/import-handoff';
import {
  createDictationSession,
  dictationFailure,
  type DictationSession,
} from '@/lib/voice/dictation';
import { createExpoRecorderEngine } from '@/lib/voice/expo-recorder';
import { createExpoSpeechEngine, probeExpoRecognizerSupport } from '@/lib/voice/expo-engine';
import { createOnDeviceTranscriber } from '@/lib/voice/on-device';
import { createVoiceRecorder } from '@/lib/voice/recorder';

/** Why a dictation did not produce a draft; each has a Spanish message in `es.dictate.errors`. */
export type DictationError =
  ChefErrorKind | 'permission-denied' | 'transcription-failed' | 'nothing_found';

export type VoiceDictation = Readonly<{
  phase: 'idle' | 'recording' | 'working';
  /** Whole seconds recorded so far. */
  seconds: number;
  /** Live text while recording on-device; empty on the Whisper path. */
  liveText: string;
  error: DictationError | null;
  /** Starts recording, or stops and makes the draft. */
  toggle: (onDraft: () => void) => void;
}>;

/** Records one dictation and turns it into a draft: one dictation is one import. */
export function useVoiceDictation(): VoiceDictation {
  const [phase, setPhase] = useState<VoiceDictation['phase']>('idle');
  const [seconds, setSeconds] = useState(0);
  const [liveText, setLiveText] = useState('');
  const [error, setError] = useState<DictationError | null>(null);
  const session = useRef<DictationSession | null>(null);
  const onDraft = useRef<() => void>(() => {});
  const ticker = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  const stopTicker = useCallback(() => clearInterval(ticker.current), []);
  useEffect(
    () => () => {
      stopTicker();
      session.current?.stop();
    },
    [stopTicker],
  );

  const finish = useCallback(
    async (current: DictationSession) => {
      stopTicker();
      setPhase('working');
      try {
        const text = (await current.result()).trim();
        // Silence: nothing to draft, so no import is used.
        if (text === '') {
          setError('nothing_found');
          return;
        }
        const result = await chefClient.importText('', text);
        if (result.status === 'none') {
          setError('nothing_found');
          return;
        }
        setImportedDraft({
          draft: recipeDraftFromImport(result.draft, ''),
          missing: result.missing,
          sourceType: 'voice',
        });
        onDraft.current();
      } catch (failure) {
        setError(failure instanceof ChefApiError ? failure.kind : dictationFailure(failure));
      } finally {
        session.current = null;
        setPhase('idle');
      }
    },
    [stopTicker],
  );

  const begin = useCallback(async () => {
    setError(null);
    setLiveText('');
    setSeconds(0);
    const next = createDictationSession(
      {
        recorder: createVoiceRecorder(createExpoRecorderEngine(), {
          onLimit: () => session.current?.stop(),
        }),
        onDevice: createOnDeviceTranscriber(createExpoSpeechEngine()),
        upload: chefClient.transcribeAudio,
        support: await probeExpoRecognizerSupport(),
      },
      { onPartial: setLiveText },
    );
    try {
      await next.start();
    } catch (failure) {
      setError(dictationFailure(failure));
      return;
    }
    session.current = next;
    setPhase('recording');
    ticker.current = setInterval(() => setSeconds((value) => value + 1), 1000);
    // The text arrives after "stop" or the limit.
    void finish(next);
  }, [finish]);

  const toggle = useCallback(
    (onReady: () => void) => {
      onDraft.current = onReady;
      if (phase === 'recording') session.current?.stop();
      else if (phase === 'idle') void begin();
    },
    [phase, begin],
  );

  return { phase, seconds, liveText, error, toggle };
}
