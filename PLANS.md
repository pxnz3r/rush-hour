# Plans

Each phase ends with a check anyone can run. The order follows the marks: the submittable assignment comes first, and the cinematic view is built on top of it.

## Phase 1: threaded core

- [x] `rushhour` package: inventory, order state machine, service, the three worker pools, packing semaphore, watchdog, recorder, shutdown. Done when: `uv run pytest -q` passes T1 to T11 and invariants I1 to I7.
- [x] Runs on the free-threaded build. Done when: the same suite passes under `uv run --python 3.14t pytest -q`.

## Phase 2: evidence

- [x] `python -m rushhour.scenarios <id>` writes `docs/evidence/<id>.log` with a verdict line. Done when: all twelve logs exist and every verdict is PASS (T12 shows the expected overselling).
- [x] Outcomes file. Done when: `outputs/outcomes-*.json` and `.csv` list every accepted order exactly once.

## Phase 3: report draft (submittable)

- [x] `docs/report/`: diagram, explanation of thread management, synchronization, resource allocation and deadlock prevention, test evidence, run instructions. Done when: an A4 PDF builds and a reviewer can trace each of R1 to R7 to code and a test.

## Phase 4: bridge

- [x] `rushhour.serve`: WebSocket snapshots at 20 Hz, events, commands. Done when: a headless client receives snapshots, sends `race_last_item(20)`, and sees exactly 1 winner.

## Phase 5: Rush Hour world

- [ ] Set, cast, stations, payment gate and HUD from `docs/world.md`, driven by live snapshots. Done when: a headless clip of T9 passes the `px-cook` bar, the user approves it, and frame p95 is under 20 ms.
- [ ] X-ray mode (locks, semaphore, thread trails). Done when: T1 and T6 can be followed from the clip alone.

## Phase 6: cinematic pass

- [ ] Opening crane shot, last-unit slow motion, card declined, late payment shattering, rush hour, closing time, sound. Done when: the full shot-list clip passes the bar and the user approves it.

## Phase 7: final submission

- [ ] Report with 3D screenshots, tested under both Python builds, single PDF. Done when: the PDF is ready to upload and print, and names and roll numbers are filled in locally.

## Later

- [ ] Java core behind the same bridge protocol, to compare with Python (only if time allows).
