import { Platform } from 'react-native';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { DICTATION_LOCALE } from './transcription';
import { probeRecognizerSupport, type SpeechEngine } from './on-device';

/** Thin wrapper over `expo-speech-recognition` (needs a development build; not Expo Go). */
export function createExpoSpeechEngine(): SpeechEngine {
  const module = ExpoSpeechRecognitionModule;
  return {
    requestPermission: async () => (await module.requestPermissionsAsync()).granted,
    start: () =>
      module.start({
        lang: DICTATION_LOCALE,
        interimResults: true,
        continuous: true,
        // Keep audio on the phone where the platform can; otherwise the system recognizer is used.
        requiresOnDeviceRecognition: module.supportsOnDeviceRecognition(),
      }),
    stop: () => module.stop(),
    subscribe: ({ onResult, onEnd, onError }) => {
      const subscriptions = [
        module.addListener('result', (event) => {
          const transcript = event.results[0]?.transcript ?? '';
          onResult(transcript, event.isFinal);
        }),
        module.addListener('end', onEnd),
        module.addListener('error', (event) => onError(event.error)),
      ];
      return () => subscriptions.forEach((subscription) => subscription.remove());
    },
  };
}

/** Whether this device or browser can dictate in es-MX (Firefox cannot: it goes to Whisper). */
export function probeExpoRecognizerSupport() {
  return probeRecognizerSupport({
    isAvailable: () => ExpoSpeechRecognitionModule.isRecognitionAvailable(),
    // Browsers accept any language tag and list none, so Mexican Spanish is assumed there.
    listLocales: async () =>
      Platform.OS === 'web'
        ? [DICTATION_LOCALE]
        : (await ExpoSpeechRecognitionModule.getSupportedLocales({})).locales,
  });
}
