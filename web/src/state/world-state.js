// Turns bridge/replay data into plain view state. Display only: the Python core decides every
// outcome (rule D003); nothing here changes a number, it only copies and groups them.

const STAGES = ['RECEIVED', 'RESERVED', 'PAID', 'PREPARING', 'DISPATCHED',
  'REJECTED', 'PAYMENT_FAILED', 'CANCELLED'];

export function emptyState() {
  return {
    hasData: false,
    gilEnabled: null,
    accepting: true,
    uptime: 0,
    products: [],          // {name, initial, available, reserved, dispatched, lockHolder}
    ordersByStage: Object.fromEntries(STAGES.map((s) => [s, []])),
    stageCounts: Object.fromEntries(STAGES.map((s) => [s, 0])),
    stations: { total: 0, busy: {}, busyCount: 0, waiting: 0 }, // busy: packer -> order id
    waitQueue: 0,
    workers: {},
    problems: [],
    recentEvents: [],      // newest last
    visits: [],            // {id, thread, product, age, outcome}: one shopper per order (visitsFrom)
  };
}

// frame = {hello, snapshot, events} from Bridge.current() or Replay.at(t).
export function buildState(frame) {
  const state = emptyState();
  const { hello, snapshot, events } = frame;
  state.recentEvents = (events || []).slice(-20);
  if (!snapshot) {
    // Before the first snapshot we can still show the shelf names from hello.
    state.products = (hello?.products || []).map((p) => ({
      name: p.name, initial: p.initial, available: p.initial, reserved: 0, dispatched: 0, lockHolder: null,
    }));
    return state;
  }
  const d = snapshot.data;
  state.hasData = true;
  state.gilEnabled = snapshot.gil_enabled;
  state.accepting = !!d.accepting;
  state.uptime = d.uptime || 0;
  state.products = d.inventory.map((p) => ({
    name: p.name, initial: p.initial, available: p.available, reserved: p.reserved,
    dispatched: p.dispatched, lockHolder: d.lock_holders[p.name] ?? null,
  }));
  for (const o of d.orders) (state.ordersByStage[o.state] ||= []).push(o);
  for (const s of STAGES) state.stageCounts[s] = d.totals[s] || 0;
  const busy = d.stations.busy || {};
  state.stations = {
    total: d.stations.total || 0, busy, busyCount: Object.keys(busy).length, waiting: d.stations.waiting || 0,
  };
  state.waitQueue = state.stations.waiting;
  state.workers = d.workers || {};
  state.problems = d.problems || [];
  state.visits = visitsFrom(events || [], state.uptime);
  return state;
}

// One shopping visit per order, for the people in the 3D view. The core settles an order in well
// under a second and the snapshot drops it 3 s later, so the view times each visit from its events:
// `received` starts it (its thread is the customer, its detail the lines), and the first of paid,
// payment_failed, cancelled or rejected is the outcome (a paid order cancelled later has already
// left). Ages are seconds before now, by the core's clock. Display only: copied, never decided.
const OUTCOMES = new Set(['paid', 'payment_failed', 'cancelled', 'rejected']);
const VISIT_WINDOW = 60; // the longest visit (walk in, pick, a slow payment, walk out) fits in this

function visitsFrom(events, now) {
  const visits = new Map();
  for (const e of events) {
    if (e.order == null) continue;
    if (e.kind === 'received') {
      const first = /'([a-z_]+)'/.exec(e.detail || ''); // detail looks like "{'rice': 1, 'bread': 2}"
      visits.set(e.order, {
        id: e.order, thread: e.thread || '', product: first ? first[1] : null,
        age: now - (Number(e.t) || 0), outcome: null,
      });
    } else if (OUTCOMES.has(e.kind)) {
      const v = visits.get(e.order);
      if (v && !v.outcome) v.outcome = { kind: e.kind, age: now - (Number(e.t) || 0) };
    }
  }
  return [...visits.values()].filter((v) => v.age >= 0 && v.age < VISIT_WINDOW);
}
