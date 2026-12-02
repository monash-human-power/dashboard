import React, { useEffect, useState } from 'react';
import CameraRecording from './CameraRecording';

type PitState = {
  revision: number; status: 'idle' | 'requested' | 'confirmed' | 'called'; sessionId: string;
  lastRiderSeenAt: string | null; lastRiderRevision: number | null; crewAuthenticated: boolean;
};
export default function PitControl({ live }: { live: boolean }): JSX.Element {
  const [state, setState] = useState<PitState | null>(null);
  const [online, setOnline] = useState(false);
  const [pending, setPending] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let stopped = false; let running = false; let controller: AbortController | null = null;
    const refresh = async () => {
      if (running) return;
      running = true; controller = new AbortController();
      const timer = setTimeout(() => controller?.abort(), 4000);
      try {
        const response = await fetch('/api/pit', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw Error('Pit connection unavailable');
        const value = await response.json();
        if (!stopped) { setState(previous => previous && previous.revision > value.revision ? previous : value); setOnline(true); }
      } catch { if (!stopped) setOnline(false); }
      finally { clearTimeout(timer); running = false; }
    };
    refresh(); const timer = setInterval(refresh, 1500);
    return () => { stopped = true; clearInterval(timer); controller?.abort(); };
  }, []);
  const send = async (path: string, body: object) => {
    setPending(true); setError(''); const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`/api/pit/${path}`, { method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const value = await response.json();
      if (!response.ok) {
        if (value.state) setState(previous => ({ ...value.state, crewAuthenticated: previous?.crewAuthenticated }));
        if (response.status === 401) setState(previous => previous && ({ ...previous, crewAuthenticated: false }));
        throw Error(value.error || 'Pit command failed');
      }
      if (path === 'login' || path === 'logout') { setCode(''); setState(previous => previous && ({ ...previous, crewAuthenticated: value.authenticated })); }
      else setState(previous => ({ ...value, crewAuthenticated: previous?.crewAuthenticated }));
    } catch (e) { setError(e instanceof Error ? e.message : 'Pit connection unavailable'); }
    finally { clearTimeout(timeout); setPending(false); }
  };
  const command = (action: string) => state && send('crew', { action, revision: state.revision, id: `${Date.now()}-${Math.random().toString(36).slice(2)}` });
  const phoneOnline = !!state?.lastRiderSeenAt && Date.now() - Date.parse(state.lastRiderSeenAt) < 7000;
  const synced = phoneOnline && state?.lastRiderRevision === state?.revision;
  const labels = { idle: 'No pit request', requested: 'Rider requesting pit', confirmed: 'Rider request confirmed', called: 'PIT THIS LAP' };
  const active = state && state.status !== 'idle';
  const buttonStyle = { padding: '10px 16px', borderRadius: 7, border: '1px solid #c7d3c8', fontWeight: 700, cursor: 'pointer' };
  return <section aria-label="Pit communication" style={{ padding: 20, border: `2px solid ${active ? '#b78327' : '#dfe8dd'}`, borderRadius: 16, background: active ? '#fff8e9' : '#fff', marginBottom: 18 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <div><h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Pit communication</h2>
        <strong role="status" style={{ fontSize: 22, color: state?.status === 'called' ? '#b33d30' : '#385839' }}>{state ? labels[state.status] : 'Connecting…'}</strong>
        <p style={{ marginBottom: 0, color: '#68736b', fontSize: 12 }}>
          {!online ? 'Connection lost — controls paused' : synced ? 'Phone received current status' : phoneOnline ? 'Delivering latest status to phone…' : 'Phone offline — status will be delivered on reconnect'}
        </p>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {!live ? <span>Return to live view to use pit controls.</span> : state?.crewAuthenticated ? <>
          <button type="button" style={{ ...buttonStyle, background: '#e6f4df' }} disabled={pending || !online || state.status !== 'requested'} onClick={() => command('confirm')}>Confirm rider request</button>
          <button type="button" style={{ ...buttonStyle, background: '#b64432', color: '#fff' }} disabled={pending || !online || state.status === 'called'} onClick={() => command('call')}>Call rider in</button>
          <button type="button" style={buttonStyle} disabled={pending || !online || state.status === 'idle'} onClick={() => command('clear')}>Clear pit call</button>
          <button type="button" style={{ ...buttonStyle, background: 'transparent', fontSize: 11 }} disabled={pending} onClick={() => send('logout', {})}>Lock controls</button>
        </> : <form onSubmit={event => { event.preventDefault(); send('login', { code }); }} style={{ display: 'flex', gap: 8 }}>
          <input aria-label="Crew access code" type="password" autoComplete="current-password" placeholder="Crew access code" value={code} onChange={event => setCode(event.target.value)} style={{ padding: 10, width: 170, border: '1px solid #c7d3c8', borderRadius: 7 }} />
          <button type="submit" style={buttonStyle} disabled={pending || !online || !code}>Unlock pit controls</button>
        </form>}
      </div>
    </div>
    {error && <p role="alert" style={{ color: '#b33d30', marginBottom: 0 }}>{error}</p>}
    <CameraRecording live={live} unlocked={!!state?.crewAuthenticated} />
  </section>;
}
