import React, { createContext, useContext, useEffect, useState } from 'react';
import { useSessionHistory } from 'components/T2/SessionHistory';
import { RaceState, liveRace } from './RaceState';
const Context = createContext<{ race: RaceState | null; online: boolean; historical: boolean }>({ race: null, online: false, historical: false });
export const useRace = () => useContext(Context);
export function RaceProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const { session, records } = useSessionHistory();
  const [data, setData] = useState<RaceState | null>(null);
  const [online, setOnline] = useState(false); const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (session) return undefined;
    let stopped = false; let busy = false; let controller: AbortController | null = null;
    const poll = async () => {
      if (busy) return; busy = true; controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 3500);
      try { const r = await fetch('/api/race', { signal: controller.signal, cache: 'no-store' });
        if (!r.ok) throw new Error('Race data unavailable');
        const value = await r.json(); if (!stopped) { setData(value); setOnline(true); }
      } catch { if (!stopped) setOnline(false); }
      finally { clearTimeout(timeout); busy = false; }
    };
    poll(); const timer = setInterval(poll, 1000);
    return () => { stopped = true; controller?.abort(); clearInterval(timer); };
  }, [session]);
  const saved = records[records.length - 1] as any;
  const race = session ? (saved?.data?.race || null) as RaceState | null : liveRace(data, now);
  return <Context.Provider value={{ race: !session && !online && race ? { ...race, gpsFresh: false, speedKmh: null } : race, online, historical: !!session }}>{children}</Context.Provider>;
}
