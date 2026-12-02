import React, { useEffect, useState } from 'react';

type SiteStatus = {
  sessionId: string;
  lastGPSAt: string | null;
  lastSensorAt: string | null;
  missingMeasurements: string[];
  upstream: { configured: boolean; lastSuccessAt: string | null; lastHttpStatus: number | null; error: string | null };
};

export default function ConnectionStatus(): JSX.Element {
  const [status, setStatus] = useState<SiteStatus | null>(null);
  const [online, setOnline] = useState(false);
  useEffect(() => {
    let stopped = false;
    let pending: AbortController | null = null;
    let loading = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        const response = await fetch('/api/connection-status', { signal: controller.signal });
        if (!response.ok) throw new Error('Connection check failed');
        const value: SiteStatus = await response.json();
        if (!stopped) { setStatus(value); setOnline(true); }
      } catch { if (!stopped) setOnline(false); }
      finally { clearTimeout(timeout); loading = false; }
    };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { stopped = true; pending?.abort(); clearInterval(timer); };
  }, []);
  const fresh = (timestamp: string | null | undefined) => !!timestamp && Date.now() - Date.parse(timestamp) < 15000;
  const tag = (label: string, healthy: boolean) => (
    <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '7px 11px',
      borderRadius: 20, background: healthy ? '#e8f3e9' : '#f1f3f2', color: healthy ? '#2b603c' : '#66716b', fontSize: 12, fontWeight: 600 }}>
      <span aria-hidden style={{ width: 6, height: 6, borderRadius: '50%', background: healthy ? '#469349' : '#98a29c' }} />{label}
    </span>
  );
  const upstreamOK = online && fresh(status?.upstream.lastSuccessAt);
  return (
    <section aria-label="Live connections" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 20 }}>
      {tag(online ? 'Server online' : 'Connecting to server', online)}
      {tag(fresh(status?.lastGPSAt) ? 'Phone GPS live' : 'Waiting for phone GPS', online && fresh(status?.lastGPSAt))}
      {tag(fresh(status?.lastSensorAt) ? 'VCU connected' : 'Waiting for VCU sensors', online && fresh(status?.lastSensorAt))}
      {tag(upstreamOK ? 'Remote telemetry accepted' : status?.upstream.configured ? 'Remote telemetry pending' : 'Local session', upstreamOK)}
      {status?.upstream.error && <span role="status" style={{ color: '#9b5a32', fontSize: 12 }}>{status.upstream.error}</span>}
      {status && status.missingMeasurements.length > 0 && <span style={{ fontSize: 12, color: '#748079' }}>Unavailable measurements are sent as 0.</span>}
    </section>
  );
}
