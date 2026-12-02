import React from 'react';
import { useRace } from './RaceContext';
import { raceTime, lapDelta } from './RaceState';
export default function RacePanel(): JSX.Element {
  const { race: r, historical, online } = useRace();
  const number = (n: number | null | undefined, unit: string) => n == null ? 'Unavailable' : `${n.toFixed(1)} ${unit}`;
  const metrics = [
    ['GPS speed', number(r?.speedKmh, 'km/h')], ['Average speed', number(r?.averageSpeedKmh, 'km/h')],
    ['Current lap', raceTime(r?.currentLapSeconds)], ['Last lap', raceTime(r?.lastLapSeconds)],
    ['Best lap', raceTime(r?.bestLapSeconds)], ['Last lap vs best', lapDelta(r?.deltaSeconds)],
    ['Time in bike', r?.gpsTimestamp ? raceTime(r.timeInBikeSeconds, true) : '--'],
    ['Distance', r ? `${(r.distanceM / 1000).toFixed(2)} km` : '--'], ['Laps', String(r?.lapCount ?? 0)],
    ['GPS accuracy', number(r?.accuracyM, 'm')], ['Power', 'Unavailable'], ['Cadence', 'Unavailable'],
  ];
  return <section aria-label="Rider GPS race data" style={{ padding: 20, background: '#fff', border: '1px solid #dce5dd', borderRadius: 14 }}>
    <h2 style={{ fontSize: 20 }}>Rider display</h2>
    <p role="status">{historical ? 'Saved GPS race data' : !online ? 'Race server disconnected' : r?.gpsFresh ? 'Phone GPS live · same timing as rider' : 'Waiting for a good phone GPS fix'}</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12 }}>
      {metrics.map(([title, value]) => <div key={title} style={{ padding: 12, background: '#f3f6f1', borderRadius: 8 }}>
        <div style={{ fontSize: 12, color: '#5d6c5e' }}>{title}</div><strong style={{ fontSize: 21 }}>{value}</strong>
      </div>)}
    </div>
    <p style={{ marginTop: 14, fontSize: 12 }}>{r?.message || 'Start GPS in the phone app.'} GPS timing is an estimate, not official race timing. Average speed uses observed GPS time, including stops; GPS gaps are excluded.</p>
    <p style={{ fontSize: 12 }}>Lap difference updates at start/finish. Negative is faster than the previous best. Power and cadence need sensors.</p>
    {!!r?.laps.length && <table style={{ width: '100%' }}><thead><tr><th>Lap</th><th>Time</th><th>GPS distance</th></tr></thead><tbody>
      {r.laps.slice(-10).reverse().map(lap => <tr key={lap.number}><td>{lap.number}</td><td>{raceTime(lap.durationSeconds)}</td><td>{(lap.distanceM / 1000).toFixed(2)} km</td></tr>)}
    </tbody></table>}
  </section>;
}
