/** False only if there is surely no network. Only browsers say it: phones find out by trying. */
export const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** Calls back when `isOnline` may have changed. Returns a way to stop. */
export function watchIsOnline(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => undefined; // Phones.
  }
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}
