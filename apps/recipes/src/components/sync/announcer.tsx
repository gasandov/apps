import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { Text } from '@/components/ui/text';

/**
 * Keeps the last text worth reading aloud: `undefined` is a passing moment that says nothing. The
 * second value sets another one, for something that the person has just asked for.
 */
export function useSpokenText(text: string | undefined) {
  const [spoken, setSpoken] = useState(text ?? '');
  if (text !== undefined && text !== spoken) {
    setSpoken(text);
  }
  return [spoken, setSpoken] as const;
}

/** Reads each new text aloud, without showing it, while its screen is in view. */
export function Announcer({ text }: Readonly<{ text: string }>) {
  const isFocused = useIsFocused();
  const last = useRef(text);
  useEffect(() => {
    const isNew = last.current !== text;
    last.current = text;
    if (isNew && isFocused && text !== '' && Platform.OS !== 'web') {
      AccessibilityInfo.announceForAccessibility(text);
    }
  }, [text, isFocused]);
  return Platform.OS === 'web' ? (
    <View role="status" className="sr-only">
      <Text>{isFocused ? text : ''}</Text>
    </View>
  ) : null;
}
