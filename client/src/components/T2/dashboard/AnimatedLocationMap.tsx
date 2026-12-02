import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  useSessionChannel as useChannel,
  useSessionHistory,
  MAX_SESSION_READINGS,
} from 'components/T2/SessionHistory';
import LocationMap, {
  LocationTimeSeriesPoint,
} from 'components/common/charts/LocationMap';
import { useLapContext } from 'components/T2/LapContext';
import styles from './AnimatedLocationMap.module.css';

interface TelemetryPayload {
  type: string;
  timestamp: string;
  sessionId: string;
  data: {
    speed: { value: number; unit: string };
    gps: {
      latitude: number;
      longitude: number;
      altitude: number;
      speed: number;
    };
  };
}

interface GPSPayload {
  type: 'gps';
  timestamp: number;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  receivedAt?: string;
}

const SERVER_URL =
  process.env.REACT_APP_T2_SERVER_URL || '';

function isValidLocation(lat: number, long: number): boolean {
  return (
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    Number.isFinite(long) &&
    long >= -180 &&
    long <= 180
  );
}

export default function AnimatedLocationMap(): JSX.Element {
  const { records, session } = useSessionHistory();
  const {
    checkpoints,
    addCheckpoint,
    removeCheckpoint,
    setStartCheckpoint,
    clearCheckpoints,
    lapCount,
    checkpointStatus,
  } = useLapContext();

  const [mode, setMode] = useState<'add' | 'remove' | 'start'>('add');
  const [locationHistory, setLocationHistory] = useState<
    LocationTimeSeriesPoint[]
  >(() =>
    records.map((record) => ({
      lat: record.data.gps.latitude,
      long: record.data.gps.longitude,
      ts: Date.parse(record.timestamp),
      speedKmh: record.data.speed.value,
    })),
  );
  const prevLapCount = useRef(lapCount);

  const modeHint = {
    add: 'Click the map to add a checkpoint.',
    remove: 'Click near an existing point to remove it.',
    start: 'Click an existing point to make it the new Start/Finish.',
  }[mode];

  const handleMapClick = (lat: number, long: number) => {
    if (mode === 'add') addCheckpoint(lat, long);
    else if (mode === 'remove') removeCheckpoint(lat, long);
    else setStartCheckpoint(lat, long);
  };

  // Retain the existing session channel for saved-session playback.
  const handleMessage = useCallback(
    (payload: string | TelemetryPayload) => {
      // Live GPS comes from the new SSE connection, not this legacy channel.
      if (!session) return;

      try {
        const parsed: TelemetryPayload =
          typeof payload === 'string' ? JSON.parse(payload) : payload;
        const { gps, speed } = parsed.data;
        const tsMs = new Date(parsed.timestamp).getTime();
        if (
          !isValidLocation(gps.latitude, gps.longitude) ||
          !Number.isFinite(tsMs)
        ) {
          return;
        }

        const point: LocationTimeSeriesPoint = {
          lat: gps.latitude,
          long: gps.longitude,
          ts: tsMs,
          speedKmh: speed.value,
        };
        setLocationHistory((prev) => [
          ...prev.slice(-(MAX_SESSION_READINGS - 1)),
          point,
        ]);
      } catch (error) {
        console.error('[T2 GPS] Invalid session telemetry:', error);
      }
    },
    [session],
  );

  useChannel('t2-telemetry', handleMessage);

  // Connect the live T2 map to the Node.js server's GPS SSE events.
  useEffect(() => {
    if (session) return undefined;

    const events = new EventSource(`${SERVER_URL}/api/events`);

    events.onopen = () => {
      console.log('[T2 GPS] Connected to server');
    };

    events.addEventListener('gps', (event: Event) => {
      try {
        const gps: GPSPayload = JSON.parse((event as MessageEvent).data);

        if (
          gps.type !== 'gps' ||
          !Number.isFinite(gps.timestamp) ||
          !isValidLocation(gps.latitude, gps.longitude)
        ) {
          console.warn('[T2 GPS] Invalid GPS coordinates');
          return;
        }

        const point: LocationTimeSeriesPoint = {
          lat: gps.latitude,
          long: gps.longitude,
          ts: gps.timestamp,
          // Android reports GPS speed in metres/second.
          speedKmh: gps.speed == null ? 0 : gps.speed * 3.6,
        };

        setLocationHistory((prev) => {
          const last = prev[prev.length - 1];
          if (
            last &&
            last.ts === point.ts &&
            last.lat === point.lat &&
            last.long === point.long
          ) {
            return prev;
          }
          return [...prev.slice(-(MAX_SESSION_READINGS - 1)), point];
        });

        console.log('[T2 GPS] Received:', point);
      } catch (error) {
        console.error('[T2 GPS] Invalid SSE event:', error);
      }
    });

    events.onerror = () => {
      console.warn('[T2 GPS] SSE connection interrupted; browser will retry');
    };

    return () => {
      events.close();
    };
  }, [session]);

  useEffect(() => {
    if (lapCount !== prevLapCount.current) {
      prevLapCount.current = lapCount;
      setLocationHistory((prev) =>
        prev.length > 1 ? [prev[prev.length - 1]] : prev,
      );
    }
  }, [lapCount]);

  return (
    <>
      <div className={styles.controlBar}>
        <div className={styles.segmentedControl}>
          {(['add', 'remove', 'start'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={mode === m ? styles.segmentActive : styles.segment}
              onClick={() => setMode(m)}
            >
              {m === 'add' ? 'Add' : m === 'remove' ? 'Remove' : 'Set Start'}
            </button>
          ))}
        </div>
        <span className={styles.hint}>{modeHint}</span>
      </div>
      <LocationMap
        compactRendering
        followCurrentLocation={!session}
        series={locationHistory}
        checkpoints={checkpoints}
        binCount={7}
        showLegend
        showDirectionCues
        arrowEvery={10}
        onMapClick={handleMapClick}
      />
      {checkpointStatus && <div role="status">{checkpointStatus}</div>}
    </>
  );
}
