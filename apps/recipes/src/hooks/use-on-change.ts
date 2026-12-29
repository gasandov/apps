import { useEffect, useEffectEvent, useState } from 'react';

/**
 * Runs `onChange` once a render with another `value` is on screen. Not for the first value.
 * `value` must not be a new object on each render: that would render without end.
 */
export function useOnChange<T>(value: T, onChange: () => void): void {
  const [seen, setSeen] = useState({ value, changes: 0 });
  if (!Object.is(seen.value, value)) {
    setSeen({ value, changes: seen.changes + 1 });
  }
  const { changes } = seen;
  const tell = useEffectEvent(onChange);
  useEffect(() => {
    if (changes > 0) tell();
  }, [changes]);
}
