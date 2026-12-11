// WebSocket client for the Python bridge (docs/protocol.md).
// It only receives state and sends commands; it never decides an outcome.

// Tiny event emitter: on('snapshot' | 'events' | 'hello' | 'closed' | 'status', fn).
export class Emitter {
  constructor() { this.handlers = {}; }
  on(name, fn) { (this.handlers[name] ||= []).push(fn); return () => this.off(name, fn); }
  off(name, fn) { this.handlers[name] = (this.handlers[name] || []).filter((f) => f !== fn); }
  emit(name, payload) { for (const fn of this.handlers[name] || []) fn(payload); }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Check a parsed message before anything else touches it. Returns true if it has the shape we rely on.
export function validate(msg) {
  if (!isObj(msg) || typeof msg.type !== 'string') return false;
  switch (msg.type) {
    case 'hello':
      return Array.isArray(msg.products) &&
        msg.products.every((p) => isObj(p) && typeof p.name === 'string' && Number.isFinite(p.initial)) &&
        isObj(msg.settings);
    case 'snapshot': {
      const d = msg.data;
      return Number.isFinite(msg.seq) && isObj(d) && Array.isArray(d.inventory) && Array.isArray(d.orders) &&
        isObj(d.stations) && isObj(d.lock_holders) && isObj(d.totals);
    }
    case 'events':
      return Array.isArray(msg.events) &&
        msg.events.every((e) => isObj(e) && Number.isFinite(e.seq) && typeof e.kind === 'string');
    case 'ack': return typeof msg.command === 'string';
    case 'error': return typeof msg.message === 'string';
    case 'closed': return isObj(msg.report);
    default: return false; // unknown types are ignored, not trusted
  }
}

// Bounded for long sessions, but long enough that a customer's "paid" event is still here while
// they walk out (about 8 s); a 500-customer rush writes a few thousand events in that time.
const MAX_EVENTS = 5000;

export class Bridge extends Emitter {
  constructor(url) {
    super();
    this.url = url;
    this.hello = null;
    this.snapshot = null;
    this.events = [];      // rolling list of recent events
    this.connected = false;
    this.ws = null;
    this.retry = 0;
    this.stopped = false;
  }

  start() { this.open(); return Promise.resolve(); }

  open() {
    if (this.stopped) return;
    let ws;
    try { ws = new WebSocket(this.url); } catch (err) {
      console.warn('[bridge] WebSocket init failed:', err?.message || err);
      this.emit('status', 'error');
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.connected = true; this.emit('status', 'connected'); };
    ws.onmessage = (e) => this.handle(e.data);
    ws.onclose = () => {
      this.connected = false;
      this.emit('status', 'disconnected');
      this.scheduleRetry();
    };
    ws.onerror = () => {
      console.warn('[bridge] WebSocket error:', this.url);
      this.emit('status', 'error');
    };
  }

  // Backoff: 0.5 s, 1 s, 2 s ... capped at 8 s, so a stopped bridge is not hammered.
  scheduleRetry() {
    if (this.stopped) return;
    const delay = Math.min(8000, 500 * 2 ** this.retry++);
    setTimeout(() => this.open(), delay);
  }

  handle(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch (err) {
      console.warn('[bridge] invalid JSON message:', err?.message || err);
      return;
    }
    if (!validate(msg)) return;
    if (msg.type === 'hello') {
      // New run: forget the old view state.
      this.hello = msg; this.snapshot = null; this.events = [];
      this.emit('hello', msg);
    } else if (msg.type === 'snapshot') {
      this.snapshot = msg; this.emit('snapshot', msg);
    } else if (msg.type === 'events') {
      this.events = this.events.concat(msg.events).slice(-MAX_EVENTS);
      this.emit('events', msg.events);
    } else if (msg.type === 'closed') {
      this.emit('closed', msg);
    }
    // ack and error are handed to listeners too
    else this.emit(msg.type, msg);
  }

  // The newest known state, same shape as Replay.at(t).
  current() { return { hello: this.hello, snapshot: this.snapshot, events: this.events }; }

  // command example: {type: 'rush', n: 30}. See docs/protocol.md for the names and limits.
  send(command) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(command));
    return true;
  }

  stop() { this.stopped = true; this.ws?.close(); }
}

export function bridgeUrl() {
  return new URLSearchParams(location.search).get('ws') || 'ws://127.0.0.1:8765';
}
