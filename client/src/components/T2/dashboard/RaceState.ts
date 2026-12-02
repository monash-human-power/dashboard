export type RacePoint = { latitude: number; longitude: number };
export type RaceState = {
  sessionId: string; revision: number;
  config: { name: string; gates: { label: string; a: RacePoint; b: RacePoint }[]; maxAccuracyM: number };
  gpsFresh: boolean; receivedAt: number | null; gpsTimestamp: number | null;
  position: RacePoint | null; accuracyM: number | null; speedKmh: number | null;
  averageSpeedKmh: number | null; distanceM: number; timeInBikeSeconds: number;
  lapCount: number; currentLapSeconds: number | null; lastLapSeconds: number | null;
  bestLapSeconds: number | null; deltaSeconds: number | null;
  lastSplit: { sector: number; durationSeconds: number; elapsedSeconds: number } | null;
  laps: { number: number; durationSeconds: number; distanceM: number; sectors: number[] }[];
  message: string; powerW: number | null; cadenceRpm: number | null; batteryVoltage: number | null;
};
export function liveRace(value: RaceState | null, now: number): RaceState | null {
  if (!value) return null;
  const age = value.receivedAt === null ? Infinity : Math.max(0, now - value.receivedAt);
  const fresh = value.gpsFresh && age < 5000;
  const extra = fresh ? age / 1000 : 0;
  return { ...value, gpsFresh: fresh, speedKmh: fresh ? value.speedKmh : null,
    accuracyM: fresh ? value.accuracyM : null,
    currentLapSeconds: value.currentLapSeconds === null ? null : value.currentLapSeconds + extra,
    timeInBikeSeconds: value.timeInBikeSeconds + extra };
}
export function raceTime(value: number | null | undefined, hours = false): string {
  if (value == null || !Number.isFinite(value)) return '--';
  const n = Math.max(0, value);
  if (hours) return `${Math.floor(n / 3600)}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(Math.floor(n) % 60).padStart(2, '0')}`;
  const ticks = Math.floor(n * 10);
  return `${Math.floor(ticks / 600)}:${String(Math.floor(ticks / 10) % 60).padStart(2, '0')}.${ticks % 10}`;
}
export const lapDelta = (value: number | null | undefined): string => value == null ? '--' : `${value >= 0 ? '+' : '-'}${Math.abs(value).toFixed(1)} s`;
