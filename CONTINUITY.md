# Continuity

Keep this file under 10 KB.

## Snapshot

- 2026-12-03 Project set up: CSC-320 OS Assignment 3 (CCP), a multithreaded supermarket order processing system with a cinematic Three.js view ("Rush Hour"). Deadline 2026-12-04.
- 2026-12-03 Docs written: brief, architecture, test plan, world bible. No code yet.

## Decisions

- D001 2026-12-03 Repo layout and agent docs from the px-start scaffold. Evidence: AGENTS.md. Result: set up.
- D002 2026-12-03 Python 3.14 threaded core (stdlib only), with the free-threaded `3.14t` build preferred. Why: quickest to write before the deadline, real parallel threads without the GIL, short code for the report. Python doesn't affect view performance, since frames are drawn in the browser. Rejected: Java (equally good fit; kept as an option if the group writes Java faster), Go (goroutines are not OS threads), Rust (too slow to write), Node (event loop, weak OS story), C++ (risk before the deadline). Evidence: docs/architecture.md "Runtime choice".
- D003 2026-12-03 The view is Three.js in the browser, connected over WebSocket, and only displays state. Why: the user wants an "absolutely epic", "maximally impressive and cinematic" 3D world; Python 3D (Ursina/Panda3D) can't reach that quickly. Keeping the core separate means the assignment still passes if the view isn't finished.
- D004 2026-12-03 Lock per product, taken in ascending product_id order, with all-or-nothing reservation. Rejected: one global inventory lock (blocks unrelated customers) and optimistic retry (unsafe, unbounded). Evidence: docs/architecture.md "Inventory".
- D005 2026-12-03 Order state changes are compare-and-set under the order's lock, and stock is released only on a transition out of a holding state. This one rule gives exactly-once release and drops late payments.
- D006 2026-12-03 Packing limit: `BoundedSemaphore(3)` with a pool of 6 packers, so the semaphore enforces the limit, not the pool size.
- D007 2026-12-03 Build order follows the marks: core and tests, then evidence, then a draft report, then the bridge, then the world, then the cinematic pass.

- D008 2026-12-03 Build with subagents to save usage (user's request): Opus writes the sync core; Sonnet builders own scenarios+tests (A) and bridge+cli+protocol (B), then the report (C); Haiku runs checks (D). Opus reviews every diff. Builders don't edit core files.
- D009 2026-12-03 Workers stop via `stop_event` plus queue `get(timeout)`, not poison pills. Simpler, and every wait has a bound.

## Now

1. Core `rushhour/{config,order,inventory,board,payment,service,recorder,customers}.py`. Status: done; smoke test with 500 orders passed I1 to I7 on 3.14 and 3.14t (GIL off).
2. Sonnet A: scenarios T1-T12 plus tests. Status: done and reviewed. 19 passed, 1 skipped (T12 needs `RUSHHOUR_UNSAFE=1`), about 12 s on both 3.14 and 3.14t. 11 evidence logs PASS; T12 shows 4 winners and stock -3. T4 uses a 1.0 s payment timeout and T5 uses 2.0 s; T9 and T11 use 80 units per product.
3. Sonnet B: `serve.py`, `cli.py`, `tests/test_bridge.py`, `docs/protocol.md`. Status: done and reviewed. Note: the front end should send `force_payment ok` before `race`.
4. Fixed in the core: the station-wait counter now counts only real waits (a non-blocking try comes first).
5. Report: done. `docs/report/report.html` is the template; `scripts/build_report.py` builds an 18-page A4 PDF and fills numbers and evidence from `docs/evidence` at build time. Member names come from the gitignored `docs/report/members.json` (copy `members.example.json`); without it, blank lines are printed for handwriting.
6. Evidence: regenerated on 3.14t with the GIL disabled. 11 of 11 PASS; T12 oversold (stock -1). Ruff is clean, 19 tests pass, 1 is skipped.
7. NOW (2026-12-03 19:30): the world is built as two looks, both at the user's request ("make bith these"): A diorama (the sloemo01/diorama kit, MIT) and B trailer (target: RDR2 and GTA VI night frames, the user's words "the bar is still rdr and gta6 visuals"). Gemini comps were rejected ("dogshit slop"). Run state lives in `cook/` (BRIEF, ROUNDS, CONTRACT); `web/src/main.js` loads `src/looks/<name>/` by `?look=`. One critic per round plus the user (waiver in cook/BRIEF.md). r01 builders: A and B, session model. 22:45: the user picked A ("lets go for look one diorama for now donot discard two"). A is at round 3 (crisp, 16.8 ms p95, but too dark); state, inbox and next steps in `cook/ROUNDS.md`. The dev server (5173) and bridge (8765) run as background tasks of this session. 23:15: the view to show is `?look=diorama&replay=demo` (90 s paced recording, `record.mjs --demo`, loops); people are drawn as whole visits timed from events (`state.visits`, `cast.js placeVisit`), full resolution always (auto step-down only with `?autoquality=1`), neon via `signs.js neonSign`. Builders stopped at the user's request ("no more builders getbit done here"). 23:40: r04 critics (2, replies in cook/critics/r04 with S01-S03 = A01-A03 since the gate parser reads only S-ids) median 4.5-6; r05 lifted hemisphere 0.4->0.8, floor/wall one ramp step, varied shirts; stills cook/wip/diorama/r7. Open for the look: pool banding (ordered dither before the palette snap), A02/A03 white wedge top right and A03 cropped red slab (reframe), door leaves read as grey slabs, signs cast no light, critic r05 not run. Assignment open: members.json, final evidence + PDF rebuild, nothing committed. Earlier plan text follows.
   Phase 5 and 6, the 3D world. The user said "Yes, start world". Run it in the px-cook loop: intake once (look directions), then builders, headless clips, 2 critics, user approval. Target, agreed with the user: "a AAA trailer shot of one stylized room", not RDR2/GTA photorealism (the user asked about that; answer: the quality is in the art assets, and realistic humans look uncanny). Stack: Vite 8 + three r187 in `web/`, WebGL renderer, connected to `rushhour.serve` per `docs/protocol.md`. Look bible: `docs/world.md`; rules: `DESIGN.md`. Characters: stylized low-poly CC0 packs (license checked before use).
8. User cost rule for subagents: "use cheaper subagents like haiku and sonnet to get it all made cheaply saving as much usage as you can without cutting corners". Apply it: Sonnet/Haiku for plumbing, data wiring and checks; the session model for look-shaping builders and critics, since cutting the look would be cutting corners. Log this as a call.
9. Not committed: everything after the scaffold commit, and the px-stack guard fix (`hooks/session-guard.mjs` plus its selftest; installed, 32/32 pass).
10. Open limit: `service.snapshot()` walks every order ever placed on each 20 Hz tick, which is fine for demos but grows with long game sessions.
11. 2026-12-21 Codebase health pass, PII/gitignore hardening, full docs (`docs/README.md`, `docs/codebase.md`, `docs/development.md`), README, CI, and tooling (`oxlint`, `knip.json`, `scripts/check.py`, `Makefile`) completed. Evidence logs T1-T12 regenerated on Python 3.14t with GIL disabled. Local report PDFs/DOCX, `submission/`, and `cook/` gitignored so no personal details or local paths enter git.

## Open problems

- Free-threaded runs: `PYTHONPATH=. UV_PROJECT_ENVIRONMENT=.venv-ft uv run --python 3.14t ...` (installed).
- Open questions for the instructor are listed in `docs/brief.md`.
