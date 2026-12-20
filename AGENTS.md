# Rush Hour

CSC-320 OS Assignment 3 (CCP): a multithreaded online order processing system for a supermarket. "Rush Hour" is its interface: a cinematic Three.js 3D view that makes the threads, locks and semaphores visible. Readers are the course instructor and the 3-member group. Deadline 2026-12-04, hard.

Priorities, in order: correct synchronization with test evidence (80% of marks), a report that explains it, then the 3D view.

## Stack

- Core: Python 3.14, free-threaded build `3.14t` preferred (also runs on 3.14). Standard library only: `threading`, `queue`, `dataclasses`.
- Bridge: `websockets` 17.x, run in its own thread with an asyncio loop.
- View: Three.js (r187) and Vite 8, under `web/`. Browser support: Baseline widely available; newly available only behind feature detection.
- Tests and lint: pytest, ruff (Python); oxlint, Vite build (web).

## Layout

- `rushhour/`: the core. Sync core: `order.py`, `inventory.py`, `board.py`, `service.py`. Support: `config.py`, `payment.py`, `recorder.py`, `customers.py`. Entry points: `scenarios.py` (T1-T12), `cli.py` (console status view), `serve.py` (WebSocket bridge).
- `tests/`: `test_scenarios.py` (T1-T11; T12 only with `RUSHHOUR_UNSAFE=1`), `test_rules.py`, `test_bridge.py`.
- `scripts/check.py`: cross-platform root check runner (ruff, pytest, web lint, web build).
- `scripts/build_report.py`: builds local `docs/report/report.pdf` (A4) with headless Chrome.
- `web/`: the Vite + Three.js world (`diorama`, `trailer`, and `grey` looks plus recorded replays).
- `docs/`: README index, architecture, codebase reference, development guide, brief, test plan, protocol, world bible, evidence logs, media stills, report template.
- `outputs/`: outcome files written at runtime (gitignored).

## Run

- Install: `uv sync`.
- Console demo: `uv run python -m rushhour.cli --fast` (drop `--fast` for real-time speeds).
- Evidence: `uv run python -m rushhour.scenarios all --evidence-dir docs/evidence`, then `... t12` for the no-locks demo.
- Bridge for the 3D view: `uv run python -m rushhour.serve` (ws://127.0.0.1:8765; messages in `docs/protocol.md`).
- Report PDF: `uv run python scripts/build_report.py` (fills names from the gitignored `docs/report/members.json`).
- Free-threaded build (no GIL): `uv python install 3.14t`, then prefix any command with `PYTHONPATH=. UV_PROJECT_ENVIRONMENT=.venv-ft uv run --python 3.14t`.

## Checks per kind of change

- All checks: `uv run python scripts/check.py` (or `make check`).
- Core logic: `uv run ruff check .` and `uv run pytest -q` (about 12 s).
- One scenario: `uv run pytest -q -k t5`.
- Web client: `npm --prefix web run lint` and `npm --prefix web run build`.
- Before submitting: the suite on both builds (`3.14` and `3.14t`), then regenerate the evidence and rebuild the PDF locally.
- View: `px-cook` loop and a frame-time probe.
- Docs only: none.

## Conventions

- Design source of truth: `docs/architecture.md`. Change it in the same commit as the code it describes.
- Requirement IDs `R1` to `R7` (`docs/brief.md`) and test IDs `T1` to `T12` and `I1` to `I7` (`docs/test-plan.md`) are used in code comments, test names and the report.
- Lock order: `order.lock` < `product.lock` (ascending product_id) < `board_lock`. Never wait on a queue, a semaphore, a sleep or I/O while holding a lock.
- Every state change goes through `OrderService._set_state()` under `order.lock`. Stock is released only on a transition out of a holding state (`RESERVED`, `PAID`, `PREPARING`).
- Every blocking call has a timeout.
- The 3D view only displays core state and sends commands; it never decides an outcome.
- No real names in the repo; the author handle is `pxnz3r`. Member names, roll numbers, and compiled reports stay local and gitignored.
- State lives in `CONTINUITY.md`, the roadmap in `PLANS.md`, look rules in `DESIGN.md` and `docs/world.md`.
- Follow the global CLAUDE.md; this file adds only what is specific to this repo.
