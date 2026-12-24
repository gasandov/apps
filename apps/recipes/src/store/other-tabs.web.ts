import { isUnsavedCopy } from './unsaved-copies.web';

type TabEvents = Readonly<{
  /** Another tab saved or left something, or this one is shown again and may have missed that. */
  onChange: () => void;
  /** The user leaves the page, which may never run again. Only what is done at once counts. */
  onLeave: () => void;
}>;

export type OtherTabs = Readonly<{
  /** Tells the other open tabs that there is something new to read. */
  announce: () => void;
  close: () => void;
}>;

/** Keeps this tab up to date with the others while it is in view. */
export function watchOtherTabs(channelName: string, { onChange, onLeave }: TabEvents): OtherTabs {
  // Without it (old browsers), tabs still catch up when shown and before saving.
  const channel =
    typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(channelName);
  function onNews() {
    // A hidden tab would read everything for nobody. It catches up when shown.
    if (document.visibilityState === 'visible') {
      onChange();
    }
  }
  channel?.addEventListener('message', onNews);

  // Another tab's last changes can arrive after this one opened: closing takes a moment.
  function onStorage({ key, newValue }: StorageEvent) {
    if (newValue !== null && isUnsavedCopy(key)) {
      onNews();
    }
  }
  window.addEventListener('storage', onStorage);

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
      onChange();
    } else {
      onLeave(); // Phones may close a hidden page without any other event.
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onLeave);

  return {
    announce: () => channel?.postMessage('saved'),
    close() {
      channel?.close();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('storage', onStorage);
    },
  };
}
