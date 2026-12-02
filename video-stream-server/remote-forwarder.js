'use strict';

class RemoteForwarder {
  constructor({ url, token, fetchImpl = fetch }) {
    this.url = url;
    this.token = token;
    this.fetch = fetchImpl;
    this.busy = false;
    this.status = { configured: Boolean(url && token), sending: false, lastSuccessAt: null, lastHttpStatus: null, error: null };
  }
  async send(payload) {
    if (!this.status.configured || this.busy) return false;
    this.busy = true;
    this.status.sending = true;
    try {
      const response = await this.fetch(this.url, { method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(4000) });
      this.status.lastHttpStatus = response.status;
      // Never expose response bodies or credentials through public status/logs.
      if (!response.ok) throw new Error(`Telemetry endpoint returned HTTP ${response.status}`);
      await response.arrayBuffer();
      this.status.lastSuccessAt = new Date().toISOString();
      this.status.error = null;
      return true;
    } catch (error) {
      this.status.error = error.name === 'TimeoutError' ? 'Telemetry request timed out' :
        (error.message?.startsWith('Telemetry endpoint returned HTTP') ? error.message : 'Unable to reach telemetry endpoint');
      return false;
    } finally { this.busy = false; this.status.sending = false; }
  }
}
module.exports = { RemoteForwarder };
