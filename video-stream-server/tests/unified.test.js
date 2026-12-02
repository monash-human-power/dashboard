const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { TelemetryModel } = require('../telemetry-model');
const { RemoteForwarder } = require('../remote-forwarder');
const { createSite } = require('../unified-server');

test('missing fields are numeric zero, never UI placeholder values', () => {
  const model = new TelemetryModel('unit-test');
  const { payload, missing } = model.snapshot(100000);
  assert.equal(payload.type, 'telemetry');
  assert.equal(payload.timestamp, new Date(100000).toISOString());
  assert.deepEqual(payload.data, { speed: { value: 0, unit: 'km/h' }, power: { value: 0, unit: 'W' },
    cadence: { value: 0, unit: 'rpm' }, batteryVoltage: { value: 0, unit: 'V' },
    sensors: {
      gyro_1: { available: false, receivedAt: null, timestamp: null, values: {} },
      temp_1: { available: false, receivedAt: null, timestamp: null, values: {} },
    },
    gps: { latitude: 0, longitude: 0, altitude: 0, speed: 0 } });
  assert.equal(missing.length, 5);
});

test('real values, GPS units, invalidation and staleness', () => {
  const model = new TelemetryModel('unit-test');
  model.acceptSensor({ sensor: 'wheel_1', timestamp: 1000, valid: true, values: { speed_kmh: 25 } }, 1000);
  model.acceptGPS({ type: 'gps', timestamp: 1000, latitude: -37, longitude: 145, speed: 5, altitude: 35 }, 1000);
  assert.equal(model.snapshot(1100).payload.data.speed.value, 25);
  assert.equal(model.snapshot(1100).payload.data.gps.speed, 18);
  assert.equal(model.snapshot(1100).payload.data.gps.altitude, 35);
  assert.equal(model.snapshot(17000).payload.data.speed.value, 0);
  assert.equal(model.snapshot(17000).payload.data.gps.latitude, 0);
  assert.throws(() => model.acceptSensor({ sensor: 'bad', timestamp: 1, valid: true, values: { power_w: NaN } }));
  assert.throws(() => model.acceptGPS({ type: 'gps', timestamp: 1, latitude: 99, longitude: 145 }));
});

test('upstream uses bearer authentication and never exposes token or body in status', async () => {
  let captured;
  const forwarder = new RemoteForwarder({ url: 'http://example.invalid/test', token: 'test-only-secret',
    fetchImpl: async (url, options) => { captured = options; return new Response('ok', { status: 200 }); } });
  const payload = new TelemetryModel('test').snapshot().payload;
  assert.equal(await forwarder.send(payload), true);
  assert.equal(captured.headers.Authorization, 'Bearer test-only-secret');
  assert.deepEqual(JSON.parse(captured.body), payload);
  assert.equal(captured.redirect, 'error');
  assert.equal(JSON.stringify(forwarder.status).includes('test-only-secret'), false);
  forwarder.fetch = async () => new Response('private detail', { status: 401 });
  assert.equal(await forwarder.send(payload), false);
  assert.equal(forwarder.status.error, 'Telemetry endpoint returned HTTP 401');
});

test('one origin serves frontend, authenticated GPS, session history and WHEP', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mhp-site-test-'));
  fs.writeFileSync(path.join(temp, 'index.html'), '<html>pit-wall-test</html>');
  const media = http.createServer((req, res) => {
    assert.equal(req.url, '/t2/mock-session-001/whep');
    res.writeHead(201, { 'Content-Type': 'application/sdp', Location: '/t2/mock-session-001/session-id' });
    res.end('test-sdp');
  });
  await new Promise(resolve => media.listen(0, '127.0.0.1', resolve));
  const site = createSite({ deviceToken: 'device-test-token', frontendDir: temp,
    dataDir: path.join(temp, 'data'), mediaUrl: `http://127.0.0.1:${media.address().port}` });
  await new Promise(resolve => site.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { site.close(); media.closeAllConnections(); await new Promise(resolve => media.close(resolve));
    await site.store.pending; fs.rmSync(temp, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${site.server.address().port}`;
  assert.match(await (await fetch(`${base}/T2`)).text(), /pit-wall-test/);
  const gps = { type: 'gps', timestamp: Date.now(), latitude: -37, longitude: 145, speed: 2, accuracy: 5 };
  assert.equal((await fetch(`${base}/api/gps`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(gps) })).status, 401);
  assert.equal((await fetch(`${base}/api/gps`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer device-test-token' }, body: JSON.stringify(gps) })).status, 200);
  await site.tick();
  const current = await (await fetch(`${base}/api/t2/current`)).json();
  assert.equal(current.data.gps.speed, 7.2);
  const history = await (await fetch(`${base}/api/t2/sessions`)).json();
  assert.equal(history.total, 1);
  const config = await (await fetch(`${base}/api/stream-config`)).json();
  assert.equal(config.whepUrl, '/whep/t2/mock-session-001/whep');
  const response = await fetch(base + config.whepUrl, { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: 'test-offer' });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('Location'), '/whep/t2/mock-session-001/session-id');
  assert.equal(await response.text(), 'test-sdp');
  assert.equal((await fetch(`${base}/api/not-found`)).status, 404);
});
