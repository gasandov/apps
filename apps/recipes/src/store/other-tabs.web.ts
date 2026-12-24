export type OtherTabs = Readonly<{
  /** Tells the other open tabs that there is something new to read. */
  announce: () => void;
  close: () => void;
}>;

/**
 * Calls `onChange` when another tab says it saved something, and when this tab
 * is shown again, as a sleeping tab may have missed that.
 */
export function watchOtherTabs(channelName: string, onChange: () => void): OtherTabs {
  // Without it (old browsers), tabs still catch up when shown and before saving.
  const channel =
    typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(channelName);
  channel?.addEventListener('message', onChange);

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
      onChange();
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    announce: () => channel?.postMessage('saved'),
    close() {
      channel?.close();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}
