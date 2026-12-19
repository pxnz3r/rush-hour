# Development guide

Setup, daily commands, free-threaded execution, and repository constraints for working on Rush Hour.

## Prerequisites

- Python 3.14 managed by `uv` (optional free-threaded `3.14t` build for GIL-free verification)
- Node.js 22+ and npm (for `web/` and `web/scripts/record.mjs`)
- Google Chrome or Chromium (only if building local PDF/DOCX reports)

## Initial setup

Install Python dependencies and web packages from their lockfiles:

```bash
uv sync --frozen
npm --prefix web ci
```

To also set up the free-threaded Python `3.14t` environment:

```bash
uv python install 3.14t
```

## Running the system

Console simulation (fast timings; drop `--fast` for real-time speed):

```bash
uv run python -m rushhour.cli --fast
```

WebSocket bridge and 3D browser view (run in two terminals):

```bash
uv run python -m rushhour.serve --fast
npm --prefix web run dev
```

Open `http://127.0.0.1:5173/` for the live bridge view, or `http://127.0.0.1:5173/?look=diorama&replay=demo` for the looping 90-second offline demo replay without starting Python.

## Checks and tests

Run the full repository check suite (Python lint, Python tests, web lint, web production build):

```bash
uv run python scripts/check.py
```

Targeted checks per area:

| Area changed | Command |
|---|---|
| Python core or tests | `uv run ruff check .` and `uv run pytest -q` |
| Single scenario test | `uv run pytest -q -k t5` |
| Unsafe race demonstration (T12) | `RUSHHOUR_UNSAFE=1 uv run pytest -q -k t12` |
| Free-threaded Python `3.14t` (PowerShell) | `$env:PYTHONPATH="."; $env:UV_PROJECT_ENVIRONMENT=".venv-ft"; uv run --python 3.14t pytest -q` |
| Web client lint and build | `npm --prefix web run lint` and `npm --prefix web run build` |
| Regenerate evidence logs | `uv run python -m rushhour.scenarios all --evidence-dir docs/evidence` and `uv run python -m rushhour.scenarios t12 --evidence-dir docs/evidence` |

## Building local reports

Member names and roll numbers stay out of git. Copy `docs/report/members.example.json` to `docs/report/members.json` (gitignored), fill in local values, and run:

```bash
uv run python scripts/build_report.py
```

To also generate the Word document locally:

```bash
uv run --with python-docx python scripts/build_docx.py
```

## Engineering constraints

- Acquire locks strictly in the order `order.lock` < `product.lock` (alphabetical by product name) < `board_lock`, and `orders_lock` < `board_lock`. Never hold a lock across a queue wait, semaphore wait, `time.sleep`, or network I/O.
- Route every order state transition through `OrderService._set_state()`. Release stock only when leaving a holding state (`RESERVED`, `PAID`, `PREPARING`) into `PAYMENT_FAILED` or `CANCELLED`.
- Pass an explicit timeout to every queue `get`, semaphore `acquire`, thread `join`, and simulated gateway call so shutdown never hangs.
- Keep `web/` display-only: it renders `snapshot` and `events` payloads and sends user commands, without deciding reservations, payments, or cancellations.
- Keep personal details local: never commit real names, roll numbers, `docs/report/members.json`, compiled PDF/DOCX reports, or `submission/` bundles.

## Manual verification checklist

Before tagging a milestone or submitting:

1. `uv run python scripts/check.py` exits 0.
2. `uv run --python 3.14t pytest -q` passes all 20 tests (1 skipped for T12) with GIL disabled.
3. `docs/evidence/T1.log` through `T11.log` show `VERDICT: PASS`, and `T12.log` demonstrates overselling under `unsafe=True`.
4. `http://127.0.0.1:5173/?look=diorama&replay=demo` renders shoppers, stocked shelves, neon signs, and packing benches with zero console errors.
5. `http://127.0.0.1:5173/` connects to `ws://127.0.0.1:8765` and reflects live orders when `rushhour.serve` is running.
