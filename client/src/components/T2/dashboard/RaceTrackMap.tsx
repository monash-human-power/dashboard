import React, { useEffect, useState, useRef } from 'react';
import { Map, TileLayer, Polyline, CircleMarker, Tooltip } from 'react-leaflet';
import { useRace } from './RaceContext';
import { useSessionHistory } from 'components/T2/SessionHistory';
import { RacePoint } from './RaceState';
import 'leaflet/dist/leaflet.css';
export default function RaceTrackMap(): JSX.Element {
  const { records } = useSessionHistory();
  const mapRef = useRef<Map | null>(null);
  const [satellite, setSatellite] = useState(true);
  const { race, historical } = useRace(); const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<RacePoint[]>([]); const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false); const [crew, setCrew] = useState(false);
  useEffect(() => { let stopped = false;
    const check = async () => { try { const response = await fetch('/api/pit'); const value = await response.json(); if (!stopped) setCrew(value.crewAuthenticated); } catch { if (!stopped) setCrew(false); } };
    check(); const timer = setInterval(check, 3000); return () => { stopped = true; clearInterval(timer); };
  }, []);
  const gate = race?.config.gates[0];
  const points = draft.length ? draft : gate ? [gate.a, gate.b] : [];
  const save = async (stint = false) => {
    if (!race || pending) return; setPending(true); setMessage('Saving...');
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 5000);
    try { const response = await fetch(stint ? '/api/pit/race/stint' : '/api/pit/race/config', {
      method: stint ? 'POST' : 'PUT', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stint ? { revision: race.revision } : { revision: race.revision, config: { gates: [{ a: draft[0], b: draft[1] }] } }),
    }); const value = await response.json(); if (!response.ok) throw new Error(value.error || 'Could not save');
      setDrawing(false); setDraft([]); setMessage(stint ? 'New rider stint armed. Time in bike starts on the next good GPS fix.' : 'Start/finish saved. Timing begins when the rider crosses the line.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Save failed'); }
    finally { clearTimeout(timer); setPending(false); }
  };
  return <div>
    <div style={{ padding: '8px 16px', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button disabled={historical || !crew || pending} onClick={() => { setDrawing(true); setDraft([]); setMessage('Click two points on opposite sides of the straight to draw a line across the road.'); }}>Place start/finish</button>
      {drawing && <><button disabled={draft.length !== 2 || pending} onClick={() => save()}>Save line and reset GPS timing</button><button onClick={() => { setDrawing(false); setDraft([]); }}>Cancel</button></>}
      <button disabled={historical || !crew || pending} onClick={() => save(true)}>Start new rider stint</button>
      {!crew && !historical && <span>Unlock Pit communication above to edit the line.</span>}
    </div>
    <p role="status" style={{ padding: '0 16px', fontSize: 13 }}>{message || (gate ? 'Yellow line: start/finish. First crossing starts the timer; each full lap returns to it in the same direction.' : 'Place one start/finish line anywhere across the chosen straight at Casey Fields.')}</p>
    <div style={{ padding: '0 16px 10px', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button onClick={() => setSatellite(value => !value)}>{satellite ? 'Street map' : 'Satellite view'}</button>
      <button onClick={() => mapRef.current?.leafletElement.setView([-38.126945, 145.314126], 17)}>Centre Casey Fields</button>
      <button disabled={!race?.position} onClick={() => { if (race?.position) mapRef.current?.leafletElement.setView([race.position.latitude, race.position.longitude], 17); }}>Find rider</button>
    </div>
    <Map ref={mapRef} scrollWheelZoom={false} center={[-38.126945, 145.314126]} zoom={17} style={{ height: 440, width: '100%' }} onclick={(event: any) => {
      if (drawing && !pending) setDraft(previous => previous.length >= 2 ? [{ latitude: event.latlng.lat, longitude: event.latlng.lng }] : [...previous, { latitude: event.latlng.lat, longitude: event.latlng.lng }]);
    }}>
      {satellite ? <TileLayer key="satellite" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics, GIS User Community" /> : <TileLayer key="street" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap contributors" />}
      <Polyline positions={records.slice(-2000).filter(record => (record.data as any).race?.gpsFresh && (record.data as any).race?.position).map(record => { const p = (record.data as any).race.position; return [p.latitude, p.longitude] as [number, number]; })} color="#37a354" weight={3} />
      {points.length === 2 && <Polyline positions={points.map(p => [p.latitude, p.longitude] as [number, number])} color="#dba500" weight={6}><Tooltip>Start / Finish</Tooltip></Polyline>}
      {points.map((p, i) => <CircleMarker key={i} center={[p.latitude, p.longitude]} radius={5} color="#dba500" />)}
      {race?.position && <CircleMarker center={[race.position.latitude, race.position.longitude]} radius={7} color={race.gpsFresh ? '#278336' : '#888'}><Tooltip>Rider GPS {race.gpsFresh ? 'live' : 'last position'}</Tooltip></CircleMarker>}
    </Map>
  </div>;
}
