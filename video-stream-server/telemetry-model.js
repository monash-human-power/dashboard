'use strict';

const METRICS = {
  speed: { keys: ['speed_kmh', 'wheel_speed_kmh'], unit: 'km/h' },
  power: { keys: ['power_w', 'power_watts'], unit: 'W' },
  cadence: { keys: ['cadence_rpm', 'rpm'], unit: 'rpm' },
  batteryVoltage: { keys: ['battery_voltage_v', 'battery_voltage', 'voltage_v'], unit: 'V' },
};

class TelemetryModel {
  constructor(sessionId, staleMs = 15000) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(sessionId)) throw new Error('Invalid SESSION_ID');
    this.sessionId = sessionId;
    this.staleMs = staleMs;
    this.sensors = new Map();
    this.gps = null;
    this.lastInputAt = null;
  }
  acceptSensor(reading, now = Date.now()) {
    if (!reading || typeof reading.sensor !== 'string' || !reading.sensor.trim() ||
        !Number.isFinite(reading.timestamp) || typeof reading.valid !== 'boolean' ||
        !reading.values || typeof reading.values !== 'object' || Array.isArray(reading.values) ||
        !Object.values(reading.values).every(Number.isFinite)) throw new Error('Invalid sensor reading');
    this.sensors.set(reading.sensor, { reading, at: now });
    this.lastInputAt = now;
  }
  acceptGPS(gps, now = Date.now()) {
    if (!gps || gps.type !== 'gps' || !Number.isFinite(gps.timestamp) ||
        !Number.isFinite(gps.latitude) || Math.abs(gps.latitude) > 90 ||
        !Number.isFinite(gps.longitude) || Math.abs(gps.longitude) > 180 ||
        ['altitude', 'accuracy', 'speed', 'heading'].some(key => gps[key] != null && !Number.isFinite(gps[key])) ||
        (gps.accuracy != null && gps.accuracy < 0)) throw new Error('Invalid GPS reading');
    this.gps = { reading: gps, at: now };
    this.lastInputAt = now;
  }
  sensorSnapshot(now = Date.now()) {
    return Object.fromEntries(['gyro_1', 'temp_1'].map(id => {
      const item = this.sensors.get(id);
      const available = !!item && item.reading.valid && now - item.at < this.staleMs;
      return [id, { available, receivedAt: item ? new Date(item.at).toISOString() : null,
        timestamp: available ? item.reading.timestamp : null,
        values: available ? { ...item.reading.values } : {} }];
    }));
  }
  snapshot(now = Date.now()) {
    const missing = [];
    const data = {};
    const freshSensors = [...this.sensors.values()].filter(item => item.reading.valid && now - item.at < this.staleMs)
      .sort((a, b) => b.at - a.at);
    for (const [metric, definition] of Object.entries(METRICS)) {
      let value;
      for (const item of freshSensors) {
        value = definition.keys.map(key => item.reading.values[key]).find(Number.isFinite);
        if (value !== undefined) break;
      }
      if (value === undefined) missing.push(metric);
      data[metric] = { value: value ?? 0, unit: definition.unit };
    }
    data.sensors = this.sensorSnapshot(now);
    const gps = this.gps && now - this.gps.at < this.staleMs ? this.gps.reading : null;
    if (!gps) missing.push('gps');
    // expo-location reports GPS speed in m/s. The remote example uses km/h.
    data.gps = { latitude: gps?.latitude ?? 0, longitude: gps?.longitude ?? 0,
      altitude: gps?.altitude ?? 0, speed: gps?.speed == null ? 0 : Math.max(0, gps.speed) * 3.6 };
    return { payload: { type: 'telemetry', timestamp: new Date(now).toISOString(), sessionId: this.sessionId, data }, missing };
  }
}
module.exports = { TelemetryModel };
