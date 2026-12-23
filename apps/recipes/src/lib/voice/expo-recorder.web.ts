import type { RecorderEngine } from './recorder';

/** Container types browsers can record, best first; Whisper accepts webm and mp4. */
const PREFERRED_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

function extensionFor(type: string): string {
  return type.includes('mp4') ? 'm4a' : 'webm';
}

/**
 * The browser engine for `createVoiceRecorder`, built on MediaRecorder.
 * expo-audio's web recorder class is not part of its public typings, so the browser API is used directly.
 */
export function createExpoRecorderEngine(): RecorderEngine {
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let stopped: Promise<void> | undefined;
  let chunks: Blob[] = [];

  function releaseMicrophone() {
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
  }

  return {
    async requestPermission() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        return true;
      } catch {
        return false;
      }
    },
    async start() {
      if (stream === undefined) throw new Error('The microphone is not available');
      const mimeType = PREFERRED_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
      chunks = [];
      try {
        const next = new MediaRecorder(stream, mimeType === undefined ? undefined : { mimeType });
        next.addEventListener('dataavailable', (event) => chunks.push(event.data));
        // Watched from the start: it also stops by itself when the microphone is unplugged.
        stopped = new Promise<void>((resolve) =>
          next.addEventListener('stop', () => resolve(), { once: true }),
        );
        next.start();
        recorder = next;
      } catch (error) {
        releaseMicrophone();
        throw error;
      }
    },
    async stop() {
      const active = recorder;
      if (active === undefined) throw new Error('The recording has not started');
      if (active.state !== 'inactive') active.stop();
      await stopped;
      releaseMicrophone();
      const type = active.mimeType === '' ? 'audio/webm' : active.mimeType.split(';')[0];
      const blob = new Blob(chunks, { type });
      const uri = URL.createObjectURL(blob);
      return {
        blob,
        name: `dictation.${extensionFor(type)}`,
        uri,
        release: () => URL.revokeObjectURL(uri),
      };
    },
  };
}
