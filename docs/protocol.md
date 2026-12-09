# Bridge protocol

For the 3D front end. Transport: WebSocket, text frames, one JSON object per frame. Default address `ws://127.0.0.1:8765` (start with `python -m rushhour.serve [--fast]`). Every message has a string `type`. Client messages over 64 KB close the connection.

## Server messages

### hello
Sent once when you connect (and again to everyone after `restart`). Reset your view when you get it.

```json
{"type": "hello",
 "products": [{"name": "milk", "initial": 12}, {"name": "golden_mango", "initial": 1}],
 "settings": {"reservation_workers": 4, "payment_workers": 8, "packing_workers": 6,
              "packing_stations": 3, "payment_timeout": 3.0, "prep_steps": 5, "snapshot_hz": 20}}
```

### snapshot
Every 50 ms (about 16 to 20 per second on Windows). `seq` counts snapshots. `gil_enabled` is false on free-threaded Python.

```json
{"type": "snapshot", "seq": 812, "gil_enabled": true,
 "data": {
   "accepting": true,
   "inventory": [{"name": "milk", "initial": 12, "available": 7, "reserved": 3,
                  "dispatched": 2, "restocked": 0, "lowest_available": 7}],
   "lock_holders": {"milk": "reserver-2", "eggs": null},
   "orders": [{"id": 17, "customer": "rush-3", "lines": {"milk": 1}, "state": "PREPARING",
               "reason": "", "since": 0.42}],
   "totals": {"DISPATCHED": 9, "PREPARING": 2},
   "stations": {"total": 3, "busy": {"packer-4": 17}, "waiting": 1},
   "workers": {"payer-1": "paying #12", "packer-2": "idle"},
   "max_preparing": 3, "problems": [], "last_seq": 340, "uptime": 41.2}}
```

- `orders`: every open order plus orders that finished in the last 3 s. `since` = seconds in the current state. `reason` explains a final state ("not enough stock", "card declined", ...).
- `states`: RECEIVED, RESERVED, PAID, PREPARING, DISPATCHED (done), REJECTED, PAYMENT_FAILED, CANCELLED (all final except the first four).
- `lock_holders`: product name to the thread name holding its lock, or null.
- `stations.busy`: packer thread name to the order id it is packing. `waiting`: packers queued on the semaphore.
- `totals` counts every order ever, by state.
- `last_seq`: newest board event number.

### events
Sent right after a snapshot when something new happened. Use it for exact-moment animation. Each event: `seq` (1, 2, 3 ...), `t` (seconds since start), `thread`, `kind`, `order` (id or null), `detail`.

```json
{"type": "events", "events": [
  {"seq": 341, "t": 41.18, "thread": "reserver-1", "kind": "reserved", "order": 17,
   "detail": "RECEIVED -> RESERVED"}]}
```

`kind` is the lowercase new state (`received`, `reserved`, `paid`, `preparing`, `dispatched`, `rejected`, `payment_failed`, `cancelled`) or one of: `stock_released`, `station_taken`, `station_freed`, `cancel_rejected`, `cancel_ignored`, `late_payment_ignored`, `restocked`, `shutdown_started`, `shutdown_finished`, `stall`, `problem`. After `restart`, `seq` starts again at 1.

### ack
Reply to a successful command, sent only to the sender.

```json
{"type": "ack", "command": "submit", "result": {"order_id": 18, "status": "ACCEPTED"}}
```

### error
Reply to a bad command. The server keeps running.

```json
{"type": "error", "command": "race", "message": "'n' must be between 1 and 500"}
```

### closed
Broadcast when `shutdown` has finished. Snapshots keep coming afterwards.

```json
{"type": "closed", "report": {
  "invariants": {"I1": {"ok": true, "detail": "stock never went below zero"}},
  "still_running": [], "files": ["outputs\\outcomes-20261203-120000.json", "outputs\\outcomes-20261203-120000.csv"]}}
```

Invariants I1 to I7; all `ok` should be true.

## Client commands

| Command | Fields | Limits | `result` in the ack |
|---|---|---|---|
| `submit` | `lines` {product: qty}, optional `payment` | up to 8 lines, qty 1..20, `payment` one of the modes below | `{"order_id", "status"}`; status is ACCEPTED, INVALID, SHUTDOWN_REJECTED or REJECTED |
| `cancel` | `order_id` | integer | `{"order_id", "status"}`; status is CANCELLED, CANCEL_REJECTED, ALREADY_FINAL or NOT_FOUND |
| `rush` | `n` | 1..500 | `{"customers": n}`. n customers each place 2 to 4 random orders with small gaps |
| `race` | `product`, `n` | n 1..500 | `{"product", "customers"}`. n customers start together (barrier) and each order 1 unit |
| `restock` | `product`, `qty` | qty 1..100 | `{"product", "qty"}` |
| `force_payment` | `mode` | see below | `{"mode"}` |
| `shutdown` | none | only while running | `{"stage": "closing"}`; `closed` follows |
| `restart` | none | only after `closed` | `{"stage": "running"}`; a new `hello` follows |

```json
{"type": "submit", "lines": {"milk": 2, "eggs": 1}, "payment": "ok"}
{"type": "cancel", "order_id": 18}
{"type": "rush", "n": 30}
{"type": "race", "product": "golden_mango", "n": 20}
{"type": "restock", "product": "avocado", "qty": 5}
{"type": "force_payment", "mode": "slow"}
{"type": "shutdown"}
```

Payment modes (apply to orders placed after the command by `submit`, `rush` and `race`):

- `random`: the core's normal mix of ok, declined and slow (default)
- `ok`: succeeds quickly
- `fail`: declined quickly
- `slow`: takes twice the payment timeout, so it ends as PAYMENT_FAILED (timed out)

A `submit` with its own `payment` overrides the current mode for that order.

`submit`, `rush`, `race` and `restock` return an `error` once the store is closing or closed.
