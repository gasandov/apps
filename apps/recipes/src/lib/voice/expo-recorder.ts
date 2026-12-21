import { AudioModule, RecordingPresets, requestRecordingPermissionsAsync } from 'expo-audio';
import type { RecorderEngine } from './recorder';

/** Recording type when the platform does not report one (expo-audio records AAC in an m4a file on phones). */
const FALLBACK_TYPE = 'audio/mp4';

function extensionFor(type: string): string {
  return type.includes('webm') ? 'webm' : 'm4a';
}

/** The expo-audio engine for `createVoiceRecorder`; works on iOS, Android and web. */
export function createExpoRecorderEngine(): RecorderEngine {
  // expo-audio exports no recorder class by name, only on AudioModule; the lint plugin reads that object as a namespace.
  // eslint-disable-next-line import/namespace
  const { AudioRecorder } = AudioModule;
  const recorder = new AudioRecorder(RecordingPresets.HIGH_QUALITY);
  return {
    async requestPermission() {
      const { granted } = await requestRecordingPermissionsAsync();
      return granted;
    },
    async start() {
      await recorder.prepareToRecordAsync();
      recorder.record();
    },
    async stop() {
      await recorder.stop();
      if (recorder.uri === null) throw new Error('The recording has no file');
      const file = await (await fetch(recorder.uri)).blob();
      const type = file.type === '' ? FALLBACK_TYPE : file.type;
      return { blob: new Blob([file], { type }), name: `dictation.${extensionFor(type)}` };
    },
  };
}
