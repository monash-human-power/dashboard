'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function failure(status, message, state) { const e = new Error(message); e.status = status; e.state = state; return e; }
function equal(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
class PitControl {
  constructor(directory, sessionId) {
    this.filename = path.join(directory, 'pit-live.json');
    this.state = { sessionId, revision: 0, status: 'idle', updatedAt: null, actor: null };
    this.processed = [];
    try {
      const saved = JSON.parse(fs.readFileSync(this.filename, 'utf8'));
      if (saved.state.sessionId === sessionId) { this.state = saved.state; this.processed = saved.processed || []; }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  execute(actor, command) {
    if (!command || typeof command.id !== 'string' || !/^[\w-]{1,100}$/.test(command.id) ||
        !Number.isSafeInteger(command.revision) || command.revision < 0)
      throw failure(400, 'Invalid pit command');
    const allowed = actor === 'rider' ? ['request', 'cancel'] : actor === 'crew' ? ['confirm', 'call', 'clear'] : [];
    if (!allowed.includes(command.action)) throw failure(403, 'This action is not available to you');
    const signature = `${actor}:${command.id}`;
    const previous = this.processed.find(item => item.id === signature);
    if (previous) {
      if (previous.action !== command.action) throw failure(409, 'Command ID already used', this.state);
      return this.state;
    }
    if (command.revision !== this.state.revision) throw failure(409, 'Pit status changed. Please try again.', this.state);
    let next;
    switch (command.action) {
      case 'request':
        if (!['idle', 'requested'].includes(this.state.status)) throw failure(409, 'The crew has already called you in', this.state);
        next = 'requested'; break;
      case 'cancel':
        if (!['idle', 'requested'].includes(this.state.status)) throw failure(409, 'Only the crew can clear a pit call', this.state);
        next = 'idle'; break;
      case 'confirm':
        if (!['requested', 'confirmed'].includes(this.state.status)) throw failure(409, 'There is no rider request to confirm', this.state);
        next = 'confirmed'; break;
      case 'call': next = 'called'; break;
      case 'clear': next = 'idle'; break;
    }
    const state = { ...this.state, revision: this.state.revision + 1, status: next, actor, updatedAt: new Date().toISOString() };
    const processed = [...this.processed.slice(-99), { id: signature, action: command.action }];
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    fs.writeFileSync(`${this.filename}.tmp`, JSON.stringify({ state, processed }), { mode: 0o600 });
    fs.renameSync(`${this.filename}.tmp`, this.filename);
    this.state = state; this.processed = processed;
    return state;
  }
}
function attachPit(app, { directory, sessionId, authorizeDevice, crewCode, emit }) {
  const pit = new PitControl(directory, sessionId);
  let lastRiderSeenAt = null; let lastRiderRevision = null;
  const snapshot = () => ({ ...pit.state, lastRiderSeenAt, lastRiderRevision });
  const cookieName = 'mhp_crew';
  const sign = value => crypto.createHmac('sha256', crewCode || '').update(value).digest('hex');
  function crewAuthenticated(req) {
    if (!crewCode) return false;
    const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(`${cookieName}=`));
    if (!cookie) return false;
    const [expiry, signature] = cookie.slice(cookieName.length + 1).split('.');
    return /^\d+$/.test(expiry || '') && Number(expiry) > Date.now() && equal(signature, sign(expiry));
  }
  const attempts = new Map();
  app.get('/api/pit', (req, res) => res.set('Cache-Control', 'no-store').json({ ...snapshot(), crewAuthenticated: crewAuthenticated(req) }));
  app.get('/api/pit/device', authorizeDevice, (req, res) => {
    lastRiderSeenAt = new Date().toISOString();
    const revision = Number(req.query.revision);
    if (Number.isSafeInteger(revision) && revision >= 0) lastRiderRevision = revision;
    res.set('Cache-Control', 'no-store').json(snapshot());
  });
  app.post('/api/pit/login', (req, res) => {
    const key = req.ip;
    const now = Date.now();
    for (const [ip, value] of attempts) if (value.until <= now) attempts.delete(ip);
    const entry = attempts.get(key) || { count: 0, until: now + 60000 };
    if (entry.count >= 5) return res.status(429).json({ error: 'Too many attempts. Try again in a minute.' });
    if (!crewCode || !equal(req.body?.code, crewCode)) {
      entry.count++; attempts.set(key, entry);
      return res.status(401).json({ error: 'Incorrect crew code' });
    }
    attempts.delete(key);
    const expiry = String(now + 8 * 3600000);
    res.setHeader('Set-Cookie', `${cookieName}=${expiry}.${sign(expiry)}; Path=/api/pit; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`);
    res.json({ authenticated: true });
  });
  app.post('/api/pit/logout', (req, res) => {
    res.setHeader('Set-Cookie', `${cookieName}=; Path=/api/pit; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
    res.json({ authenticated: false });
  });
  function execute(actor, req, res) {
    try { pit.execute(actor, req.body); const value = snapshot(); emit(value); res.json(value); }
    catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'Unable to save pit command', state: error.state ? snapshot() : undefined }); }
  }
  app.post('/api/pit/rider', authorizeDevice, (req, res) => { lastRiderSeenAt = new Date().toISOString(); execute('rider', req, res); });
  app.post('/api/pit/crew', (req, res) => {
    if (!crewAuthenticated(req)) return res.status(401).json({ error: 'Unlock crew controls first' });
    // Prevent another site from issuing commands with a crew member's cookie.
    if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Cross-site command rejected' });
    execute('crew', req, res);
  });
  function authorizeCrew(req, res, next) {
    if (!crewAuthenticated(req)) return res.status(401).json({ error: 'Unlock crew controls first' });
    if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Cross-site command rejected' });
    next();
  }
  return { snapshot, authorizeCrew };
}
module.exports = { PitControl, attachPit };
