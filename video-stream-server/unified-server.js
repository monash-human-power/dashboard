'use strict';

const express = require('express');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');
const { TelemetryModel } = require('./telemetry-model');
const { RemoteForwarder } = require('./remote-forwarder');
const { TelemetryStore } = require('./t2/telemetry-store');
const telemetryApi = require('./t2/telemetry-api');
const { RaceEngine } = require('./race-engine');
const { attachPit } = require('./pit-control');
const { attachCameras } = require('./camera-control');

function createSite(config = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { allowEIO3: true });
  const model = new TelemetryModel(config.sessionId || 'local-test-20261016');
  const forwarder = new RemoteForwarder({ url: config.remoteUrl, token: config.remoteToken });
  const store = new TelemetryStore(config.dataDir || path.join(__dirname, 'telemetry-data'));
  const mediaURL = new URL(config.mediaUrl || 'http://127.0.0.1:8889');
  const streamPath = config.streamPath || 't2/mock-session-001';
  const clients = new Set();
  let latestGPS = null;
  let latestSensor = null;
  let latestPayload = null;
  let processing = false;
  const started = Date.now();
  const race = new RaceEngine(config.dataDir || path.join(__dirname, 'telemetry-data'), model.sessionId);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  function authorize(req, res, next) {
    if (!config.deviceToken || req.get('Authorization') !== `Bearer ${config.deviceToken}`)
      return res.status(401).json({ error: 'Unauthorized' });
    next();
  }
  function emitEvent(name, data) {
    const message = `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) {
      if (client.writableEnded || client.destroyed || client.writableLength > 1024 * 1024) {
        clients.delete(client); client.destroy(); continue;
      }
      client.write(message);
    }
  }
  function status() {
    return { server: 'online', uptimeSeconds: Math.floor((Date.now() - started) / 1000), sessionId: model.sessionId,
      lastGPSAt: latestGPS?.receivedAt || null, lastSensorAt: latestSensor?.receivedAt || null,
      missingMeasurements: model.snapshot().missing.filter(name => name !== 'speed' || race.snapshot().speedKmh === null), upstream: { ...forwarder.status } };
  }
  const pit = attachPit(app, { directory: config.dataDir || path.join(__dirname, 'telemetry-data'),
    sessionId: model.sessionId, authorizeDevice: authorize, crewCode: config.crewCode,
    emit: state => { io.emit('t2-pit', state); emitEvent('pit', state); } });
  attachCameras(app, { authorizeCrew: pit.authorizeCrew, token: config.cameraAgentToken });
  app.get('/api/race', (req, res) => res.set('Cache-Control', 'no-store').json(race.snapshot()));
  app.put('/api/pit/race/config', pit.authorizeCrew, (req, res) => {
    try { race.configure(req.body.config, req.body.revision); res.json(race.snapshot()); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.post('/api/pit/race/stint', pit.authorizeCrew, (req, res) => {
    try { race.startStint(req.body.revision); res.json(race.snapshot()); }
    catch (error) { res.status(error.status || 400).json({ error: error.message }); }
  });
  app.get('/health', (req, res) => res.json({ status: 'online', website: 'MHP T2 Pit Wall' }));
  app.get('/api/connection-status', (req, res) => res.json(status()));
  app.get('/api/stream-config', (req, res) => res.json({ streamPath,
    whepUrl: `/whep/${streamPath}/whep`, whipUrl: `/whep/${streamPath}/whip`, cameras: [{name: 'front', identity: '9A67CCD3', path: streamPath}, {name: 'rear', identity: 'AA98C8E1', path: 't2/rear'}], iceServers: [] }));
  app.post('/api/gps', authorize, (req, res) => {
    const previousGPS = model.gps; const previousInput = model.lastInputAt;
    try { model.acceptGPS(req.body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    if (!race.accept(req.body)) { model.gps = previousGPS; model.lastInputAt = previousInput; return res.status(202).json({ accepted: false, race: race.snapshot() }); }
    latestGPS = { ...req.body, receivedAt: new Date().toISOString() };
    emitEvent('gps', latestGPS);
    res.json({ message: 'GPS received', accepted: true, race: race.snapshot() });
  });
  app.get('/api/gps', (req, res) => res.json(latestGPS));
  app.post('/api/telemetry', authorize, (req, res) => {
    try { model.acceptSensor(req.body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    latestSensor = { ...req.body, receivedAt: new Date().toISOString() };
    emitEvent('telemetry', latestSensor);
    res.json({ message: 'Sensor reading received' });
  });
  app.get('/api/sensors', (req, res) => res.json(model.sensorSnapshot()));
  app.get('/api/telemetry', (req, res) => res.json(latestSensor));
  app.get('/api/t2/current', (req, res) => res.json(latestPayload));
  app.use('/api/t2', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    return authorize(req, res, next);
  }, telemetryApi(store));
  store.riderEvents.on('change', ranking => io.emit('t2-riders', ranking));
  io.on('connection', socket => { if (latestPayload) socket.emit('t2-telemetry', latestPayload); });

  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    clients.add(res);
    res.write(`event: status\ndata: ${JSON.stringify(status())}\n\n`);
    res.write(`event: pit\ndata: ${JSON.stringify(pit.snapshot())}\n\n`);
    if (latestGPS) res.write(`event: gps\ndata: ${JSON.stringify(latestGPS)}\n\n`);
    if (latestSensor) res.write(`event: telemetry\ndata: ${JSON.stringify(latestSensor)}\n\n`);
    const keepalive = setInterval(() => res.write(': keep-alive\n\n'), 20000);
    res.on('close', () => { clearInterval(keepalive); clients.delete(res); });
  });

  // Same-origin WHEP signalling; video media still travels over WebRTC ICE.
  app.use('/whep', (req, res) => {
    const targetPath = req.url;
    if (!targetPath.startsWith('/') || targetPath.startsWith('//')) return res.sendStatus(400);
    const transport = mediaURL.protocol === 'https:' ? https : http;
    const headers = { ...req.headers, host: mediaURL.host };
    delete headers.cookie;
    const upstream = transport.request({ protocol: mediaURL.protocol, hostname: mediaURL.hostname,
      port: mediaURL.port, method: req.method, path: targetPath, headers }, response => {
      const responseHeaders = { ...response.headers };
      if (responseHeaders.location) {
        const location = new URL(responseHeaders.location, mediaURL);
        responseHeaders.location = `/whep${location.pathname}${location.search}`;
      }
      res.writeHead(response.statusCode, responseHeaders);
      response.pipe(res);
    });
    upstream.setTimeout(10000, () => upstream.destroy());
    upstream.on('error', () => { if (!res.headersSent) res.status(502).json({ error: 'Video service unavailable' }); else res.destroy(); });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found' }));
  const frontend = config.frontendDir || path.resolve(__dirname, '../client/build');
  app.use(express.static(frontend, { index: false, maxAge: 0 }));
  app.get('/', (req, res) => res.redirect('/T2'));
  app.get('/{*page}', (req, res) => {
    if (!req.accepts('html')) return res.sendStatus(404);
    const index = path.join(frontend, 'index.html');
    if (!fs.existsSync(index)) return res.status(503).send('Build the pit-wall frontend before starting the site.');
    res.sendFile(index);
  });
  app.use((error, req, res, next) => {
    if (!res.headersSent) res.status(error.status || 500).json({ error: error.status === 400 ? 'Invalid JSON body' : 'Server request failed' });
  });

  async function tick() {
    if (processing || model.lastInputAt === null) return;
    processing = true;
    try {
      const snapshot = model.snapshot();
      snapshot.payload.data.race = race.snapshot();
      snapshot.payload.data.speed = { value: snapshot.payload.data.race.speedKmh ?? 0, unit: 'km/h' };
      snapshot.missing = snapshot.missing.filter(name => name !== 'speed');
      snapshot.payload.data.gps.speed = snapshot.payload.data.race.speedKmh ?? 0;
      if (snapshot.payload.data.race.speedKmh === null && !snapshot.missing.includes('speed')) snapshot.missing.push('speed');
      snapshot.payload.data.gps.valid = snapshot.payload.data.race.gpsFresh;
      const saved = await store.append(`t2/${model.sessionId}/telemetry`, JSON.stringify(snapshot.payload));
      latestPayload = saved;
      io.emit('t2-telemetry', saved);
      // One bounded upload at a time; never accumulate an unbounded cellular queue.
      void forwarder.send(snapshot.payload);
      emitEvent('status', status());
    } catch { console.error('Unable to save the current session reading'); }
    finally { processing = false; }
  }
  const timer = setInterval(tick, 1000);
  function close() { clearInterval(timer); for (const client of clients) client.end(); io.close(); server.close(); }
  return { app, server, model, forwarder, store, tick, close };
}

async function readStartupConfig() {
  const config = { port: Number(process.env.PORT || 3001), host: process.env.HOST || '127.0.0.1',
    sessionId: process.env.SESSION_ID, mediaUrl: process.env.MEDIAMTX_URL,
    streamPath: process.env.STREAM_PATH, deviceToken: process.env.TELEMETRY_TOKEN, cameraAgentToken: process.env.CAMERA_AGENT_TOKEN,
    remoteUrl: process.env.REMOTE_TELEMETRY_URL, remoteToken: process.env.REMOTE_TELEMETRY_TOKEN, crewCode: process.env.PIT_CREW_CODE,
    dataDir: process.env.TELEMETRY_DATA_DIR, frontendDir: process.env.FRONTEND_DIR };
  if (process.argv.includes('--config-stdin')) {
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    console.log('Ready for runtime configuration on stdin (not logged).');
    const line = await new Promise((resolve, reject) => {
      let input = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', chunk => {
        input += chunk;
        if (input.length > 16384) reject(new Error('Runtime configuration too large'));
        if (/[\r\n]/.test(input)) {
          process.stdin.pause();
          if (process.stdin.isTTY) process.stdin.setRawMode(false);
          resolve(input.split(/[\r\n]/)[0]);
        }
      });
    });
    Object.assign(config, JSON.parse(line));
  }
  return config;
}
if (require.main === module) readStartupConfig().then(config => {
  const site = createSite(config);
  site.server.listen(config.port, config.host, () => console.log(`Combined MHP site: http://${config.host}:${config.port}/T2`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { site.close(); setTimeout(() => process.exit(0), 1000).unref(); });
}).catch(() => { console.error('Unable to load server configuration'); process.exit(1); });
module.exports = { createSite };
