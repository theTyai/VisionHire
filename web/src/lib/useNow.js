import { useEffect, useState } from 'react';
import { serverNow } from './api';

/** The server's current time, updated every `ms`. Re-renders the component each tick. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
