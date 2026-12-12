// Records a bridge session to web/public/replays/<name>.json. Node 22+, no npm packages.
//   node scripts/record.mjs --out t9 --seconds 25 --restart --rush 60
//   node scripts/record.mjs --out t1 --seconds 10 --restart --force-payment ok --race golden_mango 20
//   node scripts/record.mjs --out demo --seconds 90 --restart --demo   (the default view: a steady trickle)
// Flags: --ws URL --restart --rush N --race PRODUCT N --force-payment ok|fail|timeout|normal --cancel-random N
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const val = (name, n = 1) => { const i = argv.indexOf(`--${name}`); return i < 0 ? null : argv.slice(i + 1, i + 1 + n); };

const out = val('out')?.[0];
if (!out) { console.error('need --out <name>'); process.exit(1); }
const seconds = Number(val('seconds')?.[0] ?? 10);
const url = val('ws')?.[0] ?? 'ws://127.0.0.1:8765';

// The task names "timeout" and "normal"; the protocol calls them "slow" and "random".
const modeMap = { ok: 'ok', fail: 'fail', timeout: 'slow', slow: 'slow', normal: 'random', random: 'random' };

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const file = resolve(root, 'public', 'replays', `${out}.json`);

const ws = new WebSocket(url);
const messages = [];
let start = null;
let latestProducts = null;
let restarting = false;

const send = (cmd) => ws.send(JSON.stringify(cmd));
const after = (ms, fn) => setTimeout(fn, ms);

ws.onerror = () => { console.error(`cannot reach ${url}`); process.exit(1); };
ws.onmessage = (e) => {
  let msg;
  try { msg = JSON.parse(e.data); } catch { return; }
  if (start === null) return; // ignore anything before recording starts
  messages.push({ t: +((performance.now() - start) / 1000).toFixed(3), msg });
  if (msg.type === 'hello') latestProducts = msg.products;
  if (msg.type === 'error') console.warn('bridge error:', msg.message);
  // --restart: the bridge only restarts after a shutdown, so shut down first, then restart, then run the commands.
  if (restarting && (msg.type === 'closed' || (msg.type === 'error' && msg.command === 'shutdown'))) {
    restarting = false;
    send({ type: 'restart' });
    after(300, runCommands);
  }
};

ws.onopen = () => {
  start = performance.now();
  if (flag('restart')) { restarting = true; send({ type: 'shutdown' }); }
  else runCommands();
  after(seconds * 1000, finish);
};

function runCommands() {
  const mode = val('force-payment')?.[0];
  if (mode) {
    if (!modeMap[mode]) { console.error('bad --force-payment'); process.exit(1); }
    send({ type: 'force_payment', mode: modeMap[mode] });
  }
  const race = val('race', 2);
  if (race) send({ type: 'race', product: race[0], n: Number(race[1]) });
  const rush = val('rush')?.[0];
  if (rush) send({ type: 'rush', n: Number(rush) });
  if (flag('demo')) runDemo();
  const cancels = Number(val('cancel-random')?.[0] ?? 0);
  // Cancel random orders a little later, from ids seen in snapshots.
  if (cancels) after(Math.min(4000, seconds * 400), () => {
    const ids = new Set();
    for (const { msg } of messages) if (msg.type === 'snapshot') for (const o of msg.data.orders) ids.add(o.id);
    const pool = [...ids];
    for (let i = 0; i < cancels && pool.length; i++) {
      const k = Math.floor(Math.random() * pool.length);
      send({ type: 'cancel', order_id: pool.splice(k, 1)[0] });
    }
  });

}

// --demo: a steady trickle of shoppers for the 3D view, instead of one burst that sells out in a
// second. Orders every 1.2-2.4 s with the core's normal payment mix (most pay, some declined, some
// time out), restocks when a shelf runs low, a cancel now and then, and one golden-mango race
// (5 customers, 1 unit) at 40% of the recording to show the per-product lock.
function runDemo() {
  const names = (latestProducts || []).map((p) => p.name).filter((n) => n !== 'golden_mango');
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const latestSnapshot = () => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].msg.type === 'snapshot') return messages[i].msg.data;
    return null;
  };
  send({ type: 'force_payment', mode: 'random' }); // undo any forced mode from an earlier recording
  const end = seconds * 1000 - 2000;
  let at = 400;
  while (at < end) {
    after(at, () => {
      const lines = { [pick(names)]: 1 + Math.floor(Math.random() * 2) };
      if (Math.random() < 0.35) lines[pick(names)] = 1;
      send({ type: 'submit', lines });
    });
    at += 1200 + Math.random() * 1200;
  }
  for (let ms = 3000; ms < end; ms += 3000) {
    after(ms, () => {
      for (const p of latestSnapshot()?.inventory || []) {
        if (p.name !== 'golden_mango' && p.available < 3) send({ type: 'restock', product: p.name, qty: 6 });
      }
    });
  }
  for (let ms = 9000; ms < end; ms += 9000) {
    after(ms, () => {
      const open = (latestSnapshot()?.orders || []).filter((o) => o.state === 'RESERVED' || o.state === 'RECEIVED');
      if (open.length) send({ type: 'cancel', order_id: pick(open).id });
    });
  }
  after(Math.round(seconds * 400), () => send({ type: 'race', product: 'golden_mango', n: 5 }));
}

function finish() {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ name: out, seconds, messages }));
  const snaps = messages.filter((m) => m.msg.type === 'snapshot').length;
  console.log(`wrote ${file}: ${messages.length} messages, ${snaps} snapshots`);
  ws.close();
  process.exit(0);
}
