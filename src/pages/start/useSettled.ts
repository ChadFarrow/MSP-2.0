import { useEffect, useState } from 'react';

/** A typed value once the typing stops, so that a half address is not loaded letter by letter. */
export function useSettled(value: string, delayMs = 500): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
