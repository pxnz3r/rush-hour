// Plays a recorded session (written by scripts/record.mjs) with the same interface as Bridge.
// Driven only by a time t in seconds, so a frame rendered at a given t is always identical.
import { Emitter, validate } from './bridge.js';

const MAX_EVENTS = 5000; // same window as the live bridge (see bridge.js)

export class Replay extends Emitter {
  constructor(name) {
    super();
    this.name = name;
    this.messages = []; // [{t, msg}] sorted by t
    this.duration = 0;
    this.loaded = false;
    this._cursor = 0;
    this._lastT = -Infinity;
    this._hello = null;
    this._snapshot = null;
    this._events = [];
  }

  async start() {
    const res = await fetch(`/replays/${encodeURIComponent(this.name)}.json`);
    if (!res.ok) throw new Error(`replay ${this.name}: HTTP ${res.status}`);
    const file = await res.json();
    if (!file || !Array.isArray(file.messages)) throw new Error('replay file has no messages');
    // Drop anything that does not pass the same validation as live messages.
    this.messages = file.messages.filter((m) => Number.isFinite(m.t) && validate(m.msg));
    this.duration = this.messages.length ? this.messages[this.messages.length - 1].t : 0;
    this._cursor = 0;
    this._lastT = -Infinity;
    this._hello = null;
    this._snapshot = null;
    this._events = [];
    this.loaded = true;
    this.emit('status', 'replay');
  }

  // State at time t: the latest hello and snapshot at or before t, and the events since that hello.
  at(t) {
    if (t < this._lastT) {
      this._cursor = 0;
      this._hello = null;
      this._snapshot = null;
      this._events = [];
    }
    this._lastT = t;
    let eventsChanged = false;
    while (this._cursor < this.messages.length && this.messages[this._cursor].t <= t) {
      const { msg } = this.messages[this._cursor++];
      if (msg.type === 'hello') { this._hello = msg; this._snapshot = null; this._events = []; eventsChanged = false; }
      else if (msg.type === 'snapshot') this._snapshot = msg;
      else if (msg.type === 'events') { this._events.push(...msg.events); eventsChanged = true; }
    }
    if (eventsChanged && this._events.length > MAX_EVENTS) {
      this._events = this._events.slice(-MAX_EVENTS);
    }
    return { hello: this._hello, snapshot: this._snapshot, events: this._events };
  }

  current() { return this.at(this.duration); }
  send(command) { console.info('[replay] ignoring command', command); return false; }
  stop() {}
}
