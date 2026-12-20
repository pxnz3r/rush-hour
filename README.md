<div align="center">

<h1>Rush Hour</h1>

<p>A multithreaded supermarket order-processing system in Python 3.14 with a live Three.js 3D view of locks, semaphores, and worker threads.</p>

</div>

![Rush Hour isometric 3D diorama showing stocked supermarket aisles, shoppers, neon signage, payment gate, and packing benches](docs/media/rush-hour-diorama.png)

Rush Hour models concurrent online grocery orders under heavy contention. Customers race for scarce inventory, payments succeed, fail, or time out, cancellations arrive mid-flight, and a fixed number of packing benches bound throughput. The Python core enforces all synchronization invariants using only the standard library (`threading`, `queue`, `dataclasses`), verified on both standard Python 3.14 and the free-threaded `3.14t` build (GIL disabled). A WebSocket bridge streams 20 Hz state snapshots to a Three.js browser client that renders the store without ever deciding an outcome.

## Quick start

Install Python dependencies with `uv` and web dependencies with `npm`:

```bash
uv sync --frozen
npm --prefix web ci
```

Run the terminal simulation with fast timings:

```bash
uv run python -m rushhour.cli --fast
```

Run the WebSocket bridge and 3D browser view in two terminals:

```bash
uv run python -m rushhour.serve --fast
npm --prefix web run dev
```

Open `http://127.0.0.1:5173/` for the live bridge view, or `http://127.0.0.1:5173/?look=diorama&replay=demo` to watch the looping 90-second recorded demo without starting Python.

## Concurrency model

| Mechanism | Implementation | Guarantee |
|---|---|---|
| Per-product locks | One `threading.Lock` per product, acquired alphabetically | Unrelated products proceed in parallel; circular wait is impossible (R2, R6) |
| All-or-nothing reserve | Check every product line before modifying any count | Partial reservations never occur and stock never drops below zero (I1, I2) |
| Order state machine | Per-order lock + `OrderService._set_state()` CAS | Racing cancel and payment threads produce one winner; late payments are dropped (R3, R5) |
| Exactly-once release | Stock returns only on edges leaving `RESERVED`, `PAID`, or `PREPARING` | Cancelled or failed orders release held units once and never twice (I5) |
| Packing station limit | `BoundedSemaphore(3)` shared across 6 packer threads | At most 3 orders prepare concurrently, enforced by semaphore and not pool size (R4, I6) |
| Graceful shutdown | `accepting = False`, grace period, bounded waits, outcome recorder | New submits return `SHUTDOWN_REJECTED`; accepted orders finalize and flush to JSON/CSV (R7, I3) |

## Verified test evidence

Twenty pytest cases and twelve standalone scenarios (`T1` through `T12`) verify every requirement (`R1` to `R7`) and global invariant (`I1` to `I7`). Run the full suite:

```bash
uv run pytest -q
```

Evidence logs in `docs/evidence/T1.log` through `docs/evidence/T12.log` were generated on Python 3.14t with the GIL disabled: `T1` through `T11` pass all checks and invariants, while `T12` disables product locks (`RUSHHOUR_UNSAFE=1`) to reproduce overselling and negative stock as a control demonstration.

## Configuration

| Variable | Required | Default | Description |
|---|---|---|---|
| `RUSHHOUR_UNSAFE` | No | `0` | Set to `1` only when running `T12` to disable product locks and demonstrate the race condition. |

## Privacy

Personal details used for local academic reports (`docs/report/members.json`, compiled PDF/DOCX outputs, and `submission/`) are gitignored and stay strictly on your machine.

## Development

Read [docs/development.md](docs/development.md) for local setup, free-threaded `3.14t` commands, and manual verification steps. Browse [docs/README.md](docs/README.md) for the full documentation set, including [docs/architecture.md](docs/architecture.md), [docs/codebase.md](docs/codebase.md), [docs/protocol.md](docs/protocol.md), and [docs/test-plan.md](docs/test-plan.md). Run every check across Python and web with `uv run python scripts/check.py`.

## License and credits

Released under the [MIT License](LICENSE). Third-party 3D assets and kit credits are listed in [web/public/assets/CREDITS.md](web/public/assets/CREDITS.md), including the diorama pixel-rendering kit ported from `sloemo01/diorama` (MIT) and CC0 textures, HDRI, and models from Poly Haven and Quaternius for the alternative `trailer` look.
