import React, { useEffect, useState } from 'react';
type Reading = { available: boolean; receivedAt: string | null; values: Record<string, number> };
type Sensors = { gyro_1?: Reading; temp_1?: Reading };
export default function SensorReadings(): JSX.Element {
  const [data, setData] = useState<Sensors>({});
  const [online, setOnline] = useState(false);
  useEffect(() => {
    let stopped = false; let busy = false; let pending: AbortController | null = null;
    const refresh = async () => {
      if (busy) return; busy = true;
      const controller = new AbortController(); pending = controller;
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        const response = await fetch('/api/sensors', { signal: controller.signal });
        if (!response.ok) throw new Error('Unavailable');
        const value = await response.json();
        if (!stopped) { setData(value); setOnline(true); }
      } catch { if (!stopped) setOnline(false); }
      finally { clearTimeout(timeout); busy = false; }
    };
    refresh(); const timer = setInterval(refresh, 1500);
    return () => { stopped = true; pending?.abort(); clearInterval(timer); };
  }, []);
  const fresh = (r?: Reading) => online && !!r?.available && !!r.receivedAt && Date.now() - Date.parse(r.receivedAt) < 15000;
  const number = (r: Reading | undefined, key: string, unit: string) => fresh(r) && Number.isFinite(r?.values[key]) ? `${r!.values[key].toFixed(2)} ${unit}` : 'Unavailable';
  const card = { padding: 18, background: '#fff', border: '1px solid #dce5dd', borderRadius: 12, flex: '1 1 280px' };
  return <section aria-label="VCU sensors" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 20 }}>
    <article style={card}><h2 style={{fontSize: 18}}>Gyroscope · channel 0</h2>
      <p>{fresh(data.gyro_1) ? 'Live' : 'Unavailable — waiting for gyro_1'}</p>
      <div>Acceleration X / Y / Z: {['x','y','z'].map(axis => number(data.gyro_1, `accel_${axis}`, 'g')).join(' / ')}</div>
      <div>Angular rate X / Y / Z: {['x','y','z'].map(axis => number(data.gyro_1, `gyro_${axis}`, '°/s')).join(' / ')}</div>
    </article>
    <article style={card}><h2 style={{fontSize: 18}}>Temperature · channel 1</h2>
      <p>{fresh(data.temp_1) ? 'Live' : 'Unavailable — waiting for temp_1'}</p>
      <strong style={{fontSize: 28}}>{number(data.temp_1, 'temperature_c', '°C')}</strong>
    </article>
  </section>;
}
