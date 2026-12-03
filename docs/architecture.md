# Architecture

The core is a Python package, `rushhour`, of staged worker pools connected by FIFO queues. Each order is a small state machine guarded by its own lock. Inventory has one lock per product, always taken in product-ID order. The 3D view is a separate process that reads snapshots over a WebSocket and never touches core state.

Requirement IDs (R1 to R7) refer to `docs/brief.md`.

## Components

```mermaid
flowchart LR
    subgraph Clients
        C1[Customer threads x N]
        UI[3D view / CLI<br/>player commands]
    end

    subgraph Core["rushhour core (one process)"]
        API[OrderService API<br/>submit / cancel / shutdown]
        IQ[(intake queue<br/>bounded FIFO)]
        RW[Reservation workers x 4]
        INV[Inventory<br/>lock per product]
        PQ[(payment queue)]
        PW[Payment workers x 8]
        GW[Simulated gateway<br/>ok / fail / delay]
        RQ[(ready queue)]
        KW[Packing workers x 6]
        SEM{{Packing stations<br/>BoundedSemaphore 3}}
        ORD[Order table<br/>lock per order]
        BOARD[Status board +<br/>event log]
        WD[Watchdog]
        REC[Recorder<br/>outcomes file]
    end

    BR[Bridge thread<br/>WebSocket 20 Hz]

    C1 --> API
    UI --> BR --> API
    API --> IQ --> RW
    RW <--> INV
    RW --> PQ --> PW
    PW <--> GW
    PW --> RQ --> KW
    KW --- SEM
    RW & PW & KW & API --> ORD
    ORD --> BOARD --> BR
    WD -.watches.-> BOARD
    BOARD --> REC
```

| Component | Source file | Threads | Job |
|---|---|---|---|
| Customer generators | `rushhour/customers.py` | N (scenario-defined) | Producers. Build orders and call `submit()`; some call `cancel()` later. |
| `OrderService` | `rushhour/service.py` | Caller's thread | Assigns unique order IDs, records `RECEIVED`, enqueues to intake, and rejects submits after shutdown starts. |
| Order state machine | `rushhour/order.py` | Shared data | Holds `order.lock`, legal transitions (`ALLOWED_MOVES`), and transition history. |
| Inventory | `rushhour/inventory.py` | Shared data | One `threading.Lock` per product, alphabetical multi-item reservation, release, commit, and restock. |
| Reservation workers | `rushhour/service.py` | 4 | Take an order, reserve every line all-or-nothing, then move it to `RESERVED` or `REJECTED`. |
| Payment workers | `rushhour/service.py`, `rushhour/payment.py` | 8 | Run the simulated payment with a hard timeout (`payment_timeout`). Late results after cancel are dropped by compare-and-set. |
| Packing workers | `rushhour/service.py` | 6 | Take paid orders, acquire one of 3 packing stations (`BoundedSemaphore(3)`), prepare in steps, then dispatch. |
| Status board | `rushhour/board.py` | Shared data | Event log, live counters, stall tracker, and `Condition` variable for observer waits. |
| Watchdog | `rushhour/service.py` | 1 | Flags stalls when orders stay open with no state change past `stall_after`, and checks invariants. |
| Bridge | `rushhour/serve.py` | 1 (asyncio loop) | Streams 20 Hz snapshots and events over WebSocket and dispatches validated commands to `OrderService`. |
| Recorder | `rushhour/recorder.py` | Shutdown caller | Writes final outcomes to JSON and CSV under `outputs/`. |
| 3D browser view | `web/src/` | Separate browser process | Renders store geometry, cast, lock indicators, and packing stations from snapshots or replays. |

Stages are separate pools, so a stall in one stage cannot stop another stage's workers (R6). Pool sizes are starting values that the heavy-demand test tunes; the reasons behind them are below.

## Order lifecycle

```mermaid
stateDiagram-v2
    [*] --> RECEIVED
    RECEIVED --> RESERVED: all lines reserved
    RECEIVED --> REJECTED: any line short
    RECEIVED --> CANCELLED: cancel
    RESERVED --> PAID: payment ok
    RESERVED --> PAYMENT_FAILED: fail or timeout
    RESERVED --> CANCELLED: cancel
    PAID --> PREPARING: station acquired
    PAID --> CANCELLED: cancel
    PREPARING --> DISPATCHED: prep done
    PREPARING --> CANCELLED: cancel
    REJECTED --> [*]
    PAYMENT_FAILED --> [*]
    CANCELLED --> [*]
    DISPATCHED --> [*]
```

Rules that make R3 and R5 hold:

- **One transition function.** Every state change goes through `OrderService._set_state()` while the order's lock is held. Most callers use `_change_state(order, allowed_from, new_state)`, which does nothing and returns `False` if the current state is not in `allowed_from`. Any move not listed in `ALLOWED_MOVES` raises an error. This is compare-and-set, so two racing events (payment ok vs cancel) cannot both win.
- **Holding states.** `RESERVED`, `PAID` and `PREPARING` hold stock. The only edges out of a holding state into a terminal failure state (`PAYMENT_FAILED`, `CANCELLED`) release stock, and they release it inside the same critical section as the transition. An edge is taken at most once, so stock is released exactly once.
- **Late results are dropped.** A payment result is applied as `_change_state(order, {RESERVED}, PAID)`. If the order was cancelled meanwhile, the state is `CANCELLED`, the CAS fails, and the result is logged as `late_payment_ignored`.
- **Dispatch is final.** `DISPATCHED` commits the reservation, so the units leave the store. `cancel()` on a dispatched order returns `CANCEL_REJECTED` and changes nothing.
- **Cancel during preparation.** `cancel()` moves the order to `CANCELLED` immediately, releasing its stock. The packer checks the state between prep steps, stops when it sees the cancel, and gives its station back.

## Shared data and who guards it

| Data | Guard | Held for |
|---|---|---|
| Order table, ID counter, `accepting` flag | `orders_lock` | One insert or lookup; shutdown flips `accepting` under it |
| Each `Order` (state, reason, history) | `order.lock` | One transition plus any stock release |
| Each product's `available` and `reserved` counts | `product.lock` | Check and update, with no I/O or sleeping inside |
| Intake, payment and ready queues | `queue.Queue` (its own lock and conditions) | `put` / `get` |
| Packing stations | `BoundedSemaphore(3)` | One order's preparation |
| Status board and event log | `board_lock` | Copying a snapshot or appending one event |
| Shutdown flag | `threading.Event` | Lock-free reads |

The status board is the only thing observers read. The bridge and the CLI copy it under `board_lock` and then format or send the copy with no lock held. A slow WebSocket client can therefore never hold up a worker.

## Inventory: all-or-nothing reservation (R2)

```
reserve_all(order):
    lines = sorted(order.lines by product name)      # global lock order
    acquire product.lock for each line, in that order
    if every line has available >= qty:
        for each line: available -= qty; reserved += qty
        ok = True
    else:
        ok = False                                   # nothing was changed
    release locks in reverse order
    return ok
```

- Every check happens before any write, so a rejected order never holds a partial reservation.
- Stock can't go negative, because the check and the decrement happen under the same lock.
- Customers who want different products take different locks, so they never wait for each other.
- **Rejected alternative: one global inventory lock.** It is simpler, but it makes every customer wait for every other one, even when they want unrelated items. The brief rules that out ("without blocking unrelated customers").
- **Rejected alternative: optimistic check-then-retry with no locks.** Under the CPython GIL this is not safe without locks. The check and the write are separate bytecodes, and under heavy contention retries can repeat without bound.

## Deadlock prevention

Coffman's four conditions are mutual exclusion, hold-and-wait, no preemption and circular wait. We break circular wait with a single global lock order:

```
order.lock  <  product.lock (alphabetical by product name)  <  board_lock
orders_lock <  board_lock
```

`orders_lock` and `order.lock` are never held together.

- A thread only takes a lock ranked higher than every lock it already holds. Product locks are always taken in alphabetical order of product name, so two orders for `[milk, eggs]` and `[eggs, milk]` both take `eggs` then `milk`.
- No thread holds a lock while it waits on a queue, a semaphore, a sleep or the network. That removes hold-and-wait across stages.
- The semaphore is taken with no lock held. The packer holds a station but no locks during prep, and it takes the order lock only for the transition at each end. It dispatches before giving the station back, so the number of `PREPARING` orders never goes above 3.
- A test runs thousands of opposing-order pairs and requires them all to finish within a deadline (T8 in `docs/test-plan.md`).

## Progress and responsiveness (R6)

- **Every wait has a bound.** Queue `get(timeout=0.2)` loops re-check the stop flag. `semaphore.acquire(timeout=...)` loops re-check cancel and the stop flag. The payment wait sleeps for at most `PAYMENT_TIMEOUT`. The gateway is an outside service, so its answer arrives even if the order was cancelled meanwhile; that is the "late payment" case, and the compare-and-set drops it.
- **Condition variable.** The status board has `changed = Condition(board_lock)`. Shutdown and the tests sleep on it ("wait until every order is final") instead of checking in a busy loop.
- **Payment timeout.** `PAYMENT_TIMEOUT = 3 s` (shortened in `fast_settings()`). A delayed payment ties up one payment worker for at most `payment_timeout`, then fails with `reason="payment timed out"`. The other 7 payment workers, all reservation workers, and all packers keep going.
- **Starvation.** The queues are FIFO. A packer that gets a station takes the oldest paid order. No order can be skipped forever, because each stage serves orders in arrival order and its service time has a bound.
- **Watchdog.** If orders are still open but no order anywhere has changed state for `stall_after` seconds, it reports a stall. A deadlock looks exactly like that: every thread waiting and nothing moving. Under heavy load an order can legitimately wait a long time in a queue, so the check looks at the whole system's progress, not at how old one order is. In a correct run it never fires; invariant I7 asserts this.

## Limited resources (R4)

- **Limit: 3 packing stations**, enforced by one `BoundedSemaphore(3)` that every packer must acquire before `PREPARING` and release in a `finally`.
- **Why 3.** It models three staff at three packing benches. That is small enough that the heavy-demand test always shows a queue, and large enough to show stations working in parallel.
- **Why 6 packers with only 3 stations.** The pool is deliberately larger than the limit, so the limit is enforced by the semaphore and not by an accident of pool size. The heavy-demand test records the highest number of orders in `PREPARING` at once and asserts it is never above 3. A `BoundedSemaphore` also raises an error if a station is released twice.

## Shutdown (R7)

1. Set `accepting = False` under the intake lock. From then on, `submit()` returns `SHUTDOWN_REJECTED`.
2. Orders in `RECEIVED` or `RESERVED` (not yet paid) are cancelled with `reason="store closing"`, and their stock is released.
3. Orders in `PAID` or `PREPARING` get a grace period (`SHUTDOWN_GRACE = 10 s`) to reach `DISPATCHED`. Any that have not finished when the grace period ends are cancelled with `reason="store closing"`.
4. Set `stop_event`. Every worker waits on its queue with `get(timeout=poll_interval)`, so each one sees the flag within one poll interval and returns. Each thread is joined with a timeout. Any thread still alive at that point is reported, never silently left running.
5. Invariants are checked: `reserved == 0` for every product, `initial + restocked == available + dispatched` for every product, and every order is in a terminal state.
6. The recorder writes `outputs/outcomes-<timestamp>.json` and `.csv`: ID, lines, final state, reason, timestamps for each transition.

## Bridge protocol (3D view)

- The server sends `snapshot` messages at 20 Hz: inventory counts, active and recently finalized orders with state and timestamps, current product lock holders, station occupancy and semaphore wait count, worker states, counters, and GIL status. Each message carries a sequence number.
- The server also pushes `events` batches as transitions occur (`reserved`, `rejected`, `payment_failed`, `late_payment_ignored`, `cancel_rejected`, `stock_released`, and more), so the view can time visual beats to core events.
- The client sends JSON commands defined in `docs/protocol.md`: `submit`, `cancel`, `rush`, `race`, `restock`, `force_payment`, `shutdown`, and `restart`.
- Lock ownership is tracked directly on `Product.holder` inside `Inventory._lock_all()` and `_unlock_all()`, and station occupancy is tracked on `StatusBoard` around `BoundedSemaphore(3)` acquire and release. Neither alters locking behaviour.

## Runtime choice

- Python 3.14 free-threaded build (`3.14t`, no GIL; officially supported since PEP 779), so the threads really run in parallel. The core uses only the standard library and also runs on the normal 3.14 build. Most of the time each thread is sleeping or waiting, and both builds release the GIL during waits.
- The 3D view's frame rate depends on the browser and the GPU, not on Python. The bridge sends small snapshots, and the view smooths motion between them.

## Configuration (defaults)

| Setting | Default | Reason |
|---|---|---|
| Products | 8, some with stock 1 to 3 | Low stock makes races and rejections happen |
| Reservation workers | 4 | Reservation is short; 4 is enough to create real contention |
| Payment workers | 8 | Most payment time is waiting, so more workers than CPU cores is fine |
| Payment outcomes | 75% ok, 15% fail, 10% delay (2 to 6 s) | Some delays go past the timeout, so timeouts get tested |
| `PAYMENT_TIMEOUT` | 3 s | Puts a bound on how long one payment can hold a worker |
| Packing workers / stations | 6 / 3 | The semaphore enforces the limit, not the pool size |
| Prep time | 0.5 to 1.5 s in 5 steps | Steps give cancellation points |
| `SHUTDOWN_GRACE` | 10 s | Longest prep plus a queue wait |
| Random seed | fixed for each scenario | Runs can be reproduced for test evidence |
