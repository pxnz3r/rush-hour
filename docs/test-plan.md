# Test plan

Each scenario is a pytest test and also a runnable demo that writes a log for the report (`python -m rushhour.scenarios <name>`). Runs use fixed seeds so they can be repeated. Every scenario also checks the global invariants below.

## Global invariants (checked after every scenario, and by the watchdog while it runs)

- **I1** `available >= 0` and `reserved >= 0` for every product, at every observed moment.
- **I2** For each product, `initial + restocked == available + reserved + dispatched` (no unit created or lost).
- **I3** After shutdown, `reserved == 0` and every order is terminal.
- **I4** Each order's history is a valid path through the state machine (`docs/architecture.md`), and only one terminal state is ever reached.
- **I5** Every release happens exactly once: the number of release events equals the number of holding orders that ended in `PAYMENT_FAILED` or `CANCELLED`.
- **I6** No more than 3 orders are in `PREPARING` at any moment.
- **I7** The watchdog never reports a stall (orders open but nothing moving for `stall_after` seconds).

## Scenarios

| ID | Name | Setup | Pass when | Requirement |
|---|---|---|---|---|
| T1 | Last item race | Product stock 1; 50 customer threads start together on a barrier and each order 1 unit | Exactly 1 order ever reaches `RESERVED`, 49 `REJECTED`; stock never negative | R1, R2 |
| T2 | All-or-nothing | Order `[A x2, B x5]` with B stock 3 | `REJECTED`; A's stock unchanged; no reserve event for A | R2 |
| T3 | Payment failure | Payment forced to fail | `PAYMENT_FAILED`; stock back to its earlier value; exactly one release event | R3 |
| T4 | Payment timeout | Payment delay 6 s, timeout 1 s, plus 20 normal orders | `PAYMENT_FAILED` with reason `"payment timed out"` after about 1 s; normal orders keep dispatching meanwhile | R3, R6 |
| T5 | Cancel during payment, then late success | Delay 0.4 s (timeout 2 s), then success; cancel at 0.1 s | `CANCELLED`; stock released once; `late_payment_ignored` logged; never `PAID` | R3, R5 |
| T6 | Cancel during preparation | Cancel after prep step 2 | `CANCELLED`; station freed; stock released once | R3, R4 |
| T7 | Cancel after dispatch | Cancel a `DISPATCHED` order | `CANCEL_REJECTED`; state and stock unchanged | R3 |
| T8 | Opposing lock order | 2,000 pairs `[X, Y]` / `[Y, X]` in parallel | All threads finish within the join timeout; counts return to their starting values | R6 |
| T9 | Heavy demand | 500 orders from 50 customers, random cancels, the default payment mix | I1 to I7 hold; highest `PREPARING` count is 3 and at least one order waited for a station; record throughput and p95 time per stage | R1, R4, R5, R6 |
| T10 | Slow order isolation | One order with a 6 s payment, plus 50 normal orders | The normal orders' p95 time to dispatch is at most 1.5 x the p95 of a run without the slow order, plus 0.05 s (the slack absorbs scheduler noise) | R6 |
| T11 | Shutdown under load | 50 customers placing orders every 0.01 s; shut down after 0.25 s | New submits get `SHUTDOWN_REJECTED`; I3 holds; outcomes file lists every accepted order once; all threads joined | R7 |
| T12 | Race demonstration (unsafe build) | The T1 setup with product locks turned off (`unsafe=True`) and a 1 ms sleep between check and write | Overselling is seen (stock goes negative or more than one winner). This shows why the locks are needed. | Analysis |

T12 runs only when explicitly invoked (`python -m rushhour.scenarios t12` or `RUSHHOUR_UNSAFE=1 uv run pytest -q -k t12`), never in the default test run. It is the "before" picture for the report. A 1 ms sleep between the check and the write widens the race window so the result is reliable; the report states this explicitly.

## Evidence for the report

The brief asks for evidence of four things. These scenarios cover them:

| Brief item | Scenarios |
|---|---|
| Competing orders for the last item | T1, T12 |
| Payment failure | T3, T4 |
| Cancellation during processing | T5, T6, T7 |
| Heavy demand | T9, T10, T11 |

Each demo writes `docs/evidence/<id>.log` (the event log with timestamps and thread names) and a one-line verdict. The report quotes the verdict lines and embeds rendered 3D views alongside terminal captures.

## Checks per change

- Core logic: `uv run pytest -q`.
- One scenario: `uv run pytest -q -k t1`.
- Both builds: run the suite under `3.14` and `3.14t` before submitting.
