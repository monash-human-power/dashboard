
import React, { useState, useRef, useCallback, useEffect } from 'react';

import {
  useSessionChannel as useChannel,
  useSessionHistory,
} from 'components/T2/SessionHistory';

const TIMEOUT_MS = 3000;

const SERVER_URL =
  process.env.REACT_APP_T2_SERVER_URL || '';

interface TelemetryPayload {
  type: string;
  timestamp: string;
  sessionId: string;
  data: {
    speed: { value: number; unit: string };
    cadence: { value: number; unit: string };
    power: { value: number; unit: string };
    batteryVoltage: { value: number; unit: string };
    gps: {
      latitude: number;
      longitude: number;
      altitude: number;
      speed: number;
    };
  };
}

interface VCUTelemetry {
  sensor: string;
  timestamp: number;
  values: {
    accel_x?: number;
    accel_y?: number;
    accel_z?: number;
    gyro_x?: number;
    gyro_y?: number;
    gyro_z?: number;
    temperature_c?: number;
    [key: string]: number | undefined;
  };
  valid: boolean;
  receivedAt?: string;
}

function formatValue(value: number | undefined, digits = 3): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toFixed(digits)
    : 'N/A';
}

export default function DataDisplay(): JSX.Element {
  const { session, records } = useSessionHistory();

  // Existing session telemetry
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(
    records[records.length - 1] || null,
  );

  // New live VCU sensor telemetry
  const [vcuTelemetry, setVcuTelemetry] =
    useState<VCUTelemetry | null>(null);

  const [connected, setConnected] = useState(false);

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleMessage = useCallback((payload: string | TelemetryPayload) => {
    const parsed: TelemetryPayload =
      typeof payload === 'string' ? JSON.parse(payload) : payload;

    setTelemetry(parsed);
    setConnected(true);

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = setTimeout(() => {
      setConnected(false);
    }, TIMEOUT_MS);
  }, []);

  // Preserve the existing session communication channel
  useChannel('t2-telemetry', handleMessage);

  // Receive live readings from our new Node.js backend
  useEffect(() => {
    // Do not mix live readings with saved session playback.
    if (session) {
      return undefined;
    }

    let lastReadingAt = 0;

    const events = new EventSource(`${SERVER_URL}/api/events`);

    events.onopen = () => {
      console.log('[VCU] SSE connection established');
    };

    events.addEventListener('telemetry', (event: Event) => {
      try {
        const reading: VCUTelemetry = JSON.parse((event as MessageEvent).data);

        if (
          !reading.valid ||
          typeof reading.sensor !== 'string' ||
          !Number.isFinite(reading.timestamp) ||
          !reading.values ||
          typeof reading.values !== 'object'
        ) {
          return;
        }

        setVcuTelemetry(reading);
        lastReadingAt = Date.now();

        console.log('[VCU] Received:', reading);
      } catch (error) {
        console.error('[VCU] Invalid telemetry:', error);
      }
    });

    events.onerror = () => {
      console.warn('[VCU] SSE connection interrupted');
    };

    const connectionCheck = setInterval(() => {
      setConnected(
        lastReadingAt !== 0 &&
        Date.now() - lastReadingAt < TIMEOUT_MS
      );
    }, 1000);

    return () => {
      events.close();
      clearInterval(connectionCheck);
    };
  }, [session]);

  // Cleanup existing session timer
  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const liveStatus = connected ? 'Connected' : 'Disconnected';

  if (session) {
    return (
      <div>
        <div>Status: Saved session</div>

        {telemetry && (
          <div>
            <div>Type: {telemetry.type}</div>
            <div>Timestamp: {telemetry.timestamp}</div>
            <div>Session: {telemetry.sessionId}</div>
            <div>
              Speed: {telemetry.data.speed.value}{' '}
              {telemetry.data.speed.unit}
            </div>
            <div>
              Cadence: {telemetry.data.cadence.value}{' '}
              {telemetry.data.cadence.unit}
            </div>
            <div>
              Power: {telemetry.data.power.value}{' '}
              {telemetry.data.power.unit}
            </div>
            <div>
              Battery: {telemetry.data.batteryVoltage.value}{' '}
              {telemetry.data.batteryVoltage.unit}
            </div>
            <div>Latitude: {telemetry.data.gps.latitude}</div>
            <div>Longitude: {telemetry.data.gps.longitude}</div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div>VCU Telemetry: {liveStatus}</div>

      {vcuTelemetry ? (
        <div>
          <div>Sensor: {vcuTelemetry.sensor}</div>
          <div>
            Timestamp:{' '}
            {new Date(vcuTelemetry.timestamp).toLocaleString()}
          </div>

          <h4>Accelerometer</h4>
          <div>X: {formatValue(vcuTelemetry.values.accel_x)} g</div>
          <div>Y: {formatValue(vcuTelemetry.values.accel_y)} g</div>
          <div>Z: {formatValue(vcuTelemetry.values.accel_z)} g</div>

          <h4>Gyroscope</h4>
          <div>X: {formatValue(vcuTelemetry.values.gyro_x)} °/s</div>
          <div>Y: {formatValue(vcuTelemetry.values.gyro_y)} °/s</div>
          <div>Z: {formatValue(vcuTelemetry.values.gyro_z)} °/s</div>

          <h4>Temperature</h4>
          <div>
            {formatValue(vcuTelemetry.values.temperature_c, 2)} °C
          </div>
        </div>
      ) : (
        <p>Waiting for VCU telemetry...</p>
      )}
    </div>
  );
}
