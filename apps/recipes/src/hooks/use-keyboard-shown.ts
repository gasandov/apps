import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** Whether the phone's on-screen keyboard is open; always false on web. */
export function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // Only iOS reports the keyboard before it moves.
    const moment = Platform.OS === 'ios' ? 'Will' : 'Did';
    const subscriptions = [
      Keyboard.addListener(`keyboard${moment}Show`, () => setShown(true)),
      Keyboard.addListener(`keyboard${moment}Hide`, () => setShown(false)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return shown;
}
