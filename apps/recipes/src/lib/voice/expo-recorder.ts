import {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { File } from 'expo-file-system';
import type { RecorderEngine } from './recorder';

/** Recording type when the platform does not report one (expo-audio records AAC in an m4a file on phones). */
const FALLBACK_TYPE = 'audio/mp4';

function extensionFor(type: string): string {
  return type.includes('webm') ? 'webm' : 'm4a';
}

function deleteFile(uri: string) {
  try {
    new File(uri).delete();
  } catch {
    // Already gone, or left for the system: it is in the cache folder.
  }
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
      // iOS refuses to record without this mode.
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    },
    async stop() {
      await recorder.stop();
      // Back to playback, so the recording is heard on the speaker, not the earpiece.
      // Failing here (e.g. during a call) must not lose the recording.
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
        () => undefined,
      );
      const { uri } = recorder;
      if (uri === null) throw new Error('The recording has no file');
      const file = await (await fetch(uri)).blob();
      const type = file.type === '' ? FALLBACK_TYPE : file.type;
      return {
        blob: new Blob([file], { type }),
        name: `dictation.${extensionFor(type)}`,
        uri,
        release: () => deleteFile(uri),
      };
    },
  };
}
