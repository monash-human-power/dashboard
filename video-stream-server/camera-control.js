'use strict';
const crypto = require('crypto');

class CameraControl {
  constructor(now = Date.now) { this.now = now; this.seen = 0; this.cameras = {}; this.commands = new Map(); }
  snapshot() {
    const now = this.now();
    return { agentOnline: now - this.seen < 7000, cameras: ['front', 'rear'].map(name => {
      const raw = this.cameras[name] || {};
      const fresh = now - this.seen < 7000 && raw.connected === true && Number.isFinite(raw.ageSeconds) && raw.ageSeconds < 5;
      const command = [...this.commands.values()].reverse().find(value => value.camera === name);
      return { name, available: fresh, recording: fresh ? raw.recording : null,
        recordSeconds: fresh ? raw.recordSeconds : null, battery: fresh ? raw.battery : null,
        error: raw.error || (fresh ? '' : 'Camera control unavailable'),
        command: command ? { id: command.id, action: command.action, status: command.status === 'pending' && command.expiresAt <= now ? 'expired' : command.status, error: command.error || '' } : null };
    }) };
  }
  issue(body) {
    const { id, camera, action } = body || {};
    if (!/^[a-zA-Z0-9-]{8,80}$/.test(id || '') || !['front', 'rear'].includes(camera) || !['start', 'stop'].includes(action)) throw Object.assign(Error('Invalid camera command'), { status: 400 });
    const previous = this.commands.get(id);
    if (previous) {
      if (previous.camera !== camera || previous.action !== action) throw Object.assign(Error('Command ID already used'), { status: 409 });
      return this.snapshot();
    }
    const state = this.snapshot().cameras.find(value => value.name === camera);
    if (!state.available) throw Object.assign(Error('Camera control is offline'), { status: 409 });
    if (state.command?.status === 'pending') throw Object.assign(Error('Wait for the current camera command'), { status: 409 });
    this.commands.set(id, { id, camera, action, expiresAt: this.now() + 12000, status: 'pending' });
    while (this.commands.size > 100) this.commands.delete(this.commands.keys().next().value);
    return this.snapshot();
  }
  exchange(body) {
    if (!body || !Array.isArray(body.cameras) || body.cameras.length > 2 || (body.results && (!Array.isArray(body.results) || body.results.length > 20))) throw Object.assign(Error('Invalid camera report'), { status: 400 });
    this.seen = this.now();
    for (const item of body.cameras) {
      if (!['front', 'rear'].includes(item.name)) continue;
      this.cameras[item.name] = { connected: item.connected === true, recording: typeof item.recording === 'boolean' ? item.recording : null,
        ageSeconds: Number.isFinite(item.ageSeconds) && item.ageSeconds >= 0 ? item.ageSeconds : Infinity,
        recordSeconds: Number.isFinite(item.recordSeconds) ? item.recordSeconds : null,
        battery: Number.isFinite(item.battery) ? item.battery : null, error: String(item.error || '').slice(0,200) };
    }
    for (const result of body.results || []) {
      const command = this.commands.get(result.id);
      if (command?.status === 'pending' && ['confirmed','failed'].includes(result.status)) {
        command.status = result.status; command.error = String(result.error || '').slice(0,200);
      }
    }
    return { commands: [...this.commands.values()].filter(command => command.status === 'pending' && command.expiresAt > this.now()) };
  }
}
function attachCameras(app, { authorizeCrew, token }) {
  const controller = new CameraControl();
  app.get('/api/pit/cameras', (req,res) => res.set('Cache-Control','no-store').json(controller.snapshot()));
  app.post('/api/pit/cameras/command', authorizeCrew, (req,res) => {
    try { res.json(controller.issue(req.body)); } catch (error) { res.status(error.status || 500).json({error:error.message}); }
  });
  app.post('/api/camera-agent/exchange', (req,res) => {
    const actual = Buffer.from(req.get('Authorization') || ''); const expected = Buffer.from(`Bearer ${token || ''}`);
    if (!token || actual.length !== expected.length || !crypto.timingSafeEqual(actual,expected)) return res.status(401).json({error:'Unauthorized'});
    try { res.set('Cache-Control','no-store').json(controller.exchange(req.body)); } catch(error) { res.status(error.status || 500).json({error:error.message}); }
  });
  return controller;
}
module.exports = { CameraControl, attachCameras };
