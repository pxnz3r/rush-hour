# Codebase reference

Complete module map for the Python synchronization core, tests, build scripts, and Three.js browser client.

## Repository layout

| Path | Role |
|---|---|
| `rushhour/` | Multithreaded order processing core, CLI monitor, scenarios, and WebSocket bridge. |
| `tests/` | Unit tests for state/validation rules, scenario verification tests T1 to T12, and bridge integration tests. |
| `web/` | Vite 8 + Three.js r187 browser client visualizing live snapshots or recorded replays. |
| `scripts/` | Cross-platform check runner (`check.py`) and local report builders (`build_report.py`, `build_docx.py`, `finish_docx.ps1`). |
| `docs/` | Architecture, protocol, test plan, evidence logs, media renders, and report template. |

## Python core (`rushhour/`)

All core modules use only the Python 3.14 standard library (`threading`, `queue`, `dataclasses`, `json`, `csv`), except `serve.py` which uses `websockets`.

| File | Key symbols | Responsibility |
|---|---|---|
| `rushhour/__init__.py` | package exports | Exposes core package entry points. |
| `rushhour/config.py` | `DEFAULT_STOCK`, `Settings`, `fast_settings` | Store starting inventory, worker counts, timeouts, prep steps, and fast test profile. |
| `rushhour/order.py` | `Order`, `ALL_STATES`, `HOLDING_STATES`, `FINAL_STATES`, `ALLOWED_MOVES` | Per-order lock (`order.lock`), legal transition graph, history log, and thread-safe `get_state()` / `summary()`. |
| `rushhour/inventory.py` | `Product`, `Inventory` | One `threading.Lock` per product, alphabetical acquisition order in `reserve_all()`, `release()`, `commit()`, `restock()`, `snapshot()`, and `lock_holders()`. Supports `unsafe=True` strictly for T12. |
| `rushhour/board.py` | `StatusBoard` | Central observer state guarded by `board_lock` with a `threading.Condition` (`changed`) for non-polling waits (`wait_for_state`, `wait_all_final`), event log (`events_since`), station counters, and stall detection (`check_for_stall`). |
| `rushhour/payment.py` | `choose_payment`, `run_payment` | Simulated external payment gateway producing `ok`, `fail`, or delayed responses bounded by `payment_timeout`. |
| `rushhour/service.py` | `OrderService` | Owns `orders_lock`, bounded queues (`intake_queue`, `payment_queue`, `ready_queue`), three worker pools (4 reservation, 8 payment, 6 packing), `BoundedSemaphore(3)`, watchdog thread, single transition entry point (`_set_state` / `_change_state`), `submit()`, `cancel()`, `restock()`, `shutdown()`, `check_invariants()`, and `snapshot()`. |
| `rushhour/customers.py` | `CustomerThread`, `random_lines` | Producer threads that submit order batches, optionally synchronize on a `threading.Barrier`, and trigger timed cancellations. |
| `rushhour/recorder.py` | `write_outcomes`, `format_event` | Writes final per-order outcomes and summary counts to `outputs/outcomes-<timestamp>.json` and `.csv` on shutdown. |
| `rushhour/scenarios.py` | `t1_last_item_race` .. `t12_unsafe_race`, `SCENARIOS`, `format_report`, `main` | Executable test scenarios T1 to T12 with invariant checks and evidence log writer (`python -m rushhour.scenarios`). |
| `rushhour/cli.py` | `start_customers`, `print_status`, `main` | Plain-text terminal monitor polling `snapshot()` and `board.events_since()` without blocking workers. |
| `rushhour/serve.py` | `BridgeServer`, `CommandError`, input validators, `main` | Asyncio WebSocket server streaming `hello`, 20 Hz `snapshot`, `events`, and `closed` messages while validating and dispatching client commands. |

### Lock hierarchy and invariants

Every thread acquires locks strictly in ascending order and never waits on a queue, semaphore, sleep, or network socket while holding a lock:

1. `order.lock` < `product.lock` (sorted alphabetically by product name) < `board_lock`.
2. `orders_lock` < `board_lock`.
3. `orders_lock` and `order.lock` are never held at the same time.

State mutations happen exclusively inside `OrderService._set_state()` under `order.lock`. Stock is released only when an order leaves a holding state (`RESERVED`, `PAID`, `PREPARING`) into `PAYMENT_FAILED` or `CANCELLED`, guaranteeing exactly-once release (invariant I5).

## Tests (`tests/`)

| File | Coverage |
|---|---|
| `tests/test_rules.py` | Unit tests for illegal transitions, compare-and-set state checks, input validation (unknown products, zero/bool/empty orders), and post-shutdown rejection. |
| `tests/test_scenarios.py` | Pytest wrappers for scenarios T1 to T11; T12 runs only when `RUSHHOUR_UNSAFE=1`. |
| `tests/test_bridge.py` | End-to-end WebSocket tests for `hello`, 20 Hz snapshots, `submit`, `cancel`, `race`, `restock`, `force_payment`, `shutdown`, `restart`, and malformed input errors. |

## Scripts (`scripts/`)

| File | Usage | Purpose |
|---|---|---|
| `scripts/check.py` | `uv run python scripts/check.py` | Runs Python lint (`ruff`), Python tests (`pytest`), web lint (`oxlint`), and web build (`vite build`). |
| `scripts/build_report.py` | `uv run python scripts/build_report.py` | Populates `docs/report/report.html` from `docs/evidence/*.log` and local `docs/report/members.json`, then prints A4 PDF via headless Chrome. |
| `scripts/build_docx.py` | `uv run --with python-docx python scripts/build_docx.py` | Converts built HTML, rendered SVG diagrams, terminal captures, and 3D views into `docs/report/report.docx`. |
| `scripts/finish_docx.ps1` | `pwsh scripts/finish_docx.ps1` | Updates Word TOC and page fields via Windows Word COM and copies the finished file to local `submission/`. |

## Browser 3D client (`web/`)

The browser app displays core state and sends user commands; it never decides an order outcome.

| Path | Responsibility |
|---|---|
| `web/src/main.js` | Initializes WebGLRenderer (AgX tone mapping, sRGB, `webglcontextlost` handling), loads the active look module, runs the `requestAnimationFrame` loop, and exposes `window.__cook` for deterministic headless captures. |
| `web/src/layout.js` | Shared spatial coordinates (floor dimensions, 8 shelf islands, payment arch, 3 packing benches, dispatch dock) used by every look. |
| `web/src/net/bridge.js` | WebSocket client connecting to `rushhour.serve` with message validation and reconnect handling. |
| `web/src/net/replay.js` | Deterministic JSON replay loader with cursor-based frame lookup (`at(t)`) for offline demos (`demo`, `t1`, `t9`). |
| `web/src/state/world-state.js` | Normalizes raw snapshots and event streams into products, orders, stations, workers, lock holders, and timed customer visits. |
| `web/src/debug/hud.js` | Toggleable (`H` key or `?hud=1`) overlay displaying live order totals, lock ownership, and frame stats. |
| `web/src/looks/diorama/` | Default stylized isometric diorama look: procedural store geometry (`store.js`, `details.js`, `islands.js`, `stock.js`), palette-snapped pixel post pass (`kit/post.js`), neon signs (`signs.js`), custom rigs and visit animation (`figure.js`, `cast.js`, `kit/`). |
| `web/src/looks/trailer/` | Alternative dark PBR look using CC0 Poly Haven textures/HDRI/models and Quaternius mannequin (`assets.js`, `store.js`, `floor.js`, `haze.js`, `lut.js`, `post.js`, `people.js`, `window.js`). |
| `web/src/looks/grey/index.js` | Minimal greybox reference look for verifying layout and snapshot wiring. |
| `web/scripts/record.mjs` | Node 22+ CLI recorder that drives a live bridge session and writes `web/public/replays/<name>.json`. |
