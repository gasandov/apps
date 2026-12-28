import { AccessibilityInfo, type HostInstance, Platform } from 'react-native';

/** Moves the focus to a text, so that keyboards and screen readers go on from there. */
export function focusOn(element: HostInstance | null): void {
  if (!element) return;
  if (Platform.OS === 'web') element.focus();
  else AccessibilityInfo.sendAccessibilityEvent(element, 'focus');
}
