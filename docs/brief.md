# Brief

CSC-320 Operating Systems, Assignment 3 (Complex Computing Problem). Group of 3. Marks: 10. Deadline: 2026-12-04, hard (no extension).

## The problem

A supermarket takes online orders from many customers at once. Each order checks availability, reserves stock, runs a simulated payment and is prepared for dispatch. Customers can cancel before dispatch. At peak hours several customers race for the last unit, payments fail or stall, and only a few orders can be prepared at a time. The system must run all of this concurrently without overselling, losing orders or blocking unrelated customers.

## Requirements (numbered for traceability)

- **R1 Concurrent orders.** Many orders in flight at once. Each has a unique ID and one or more `(product, quantity)` lines.
- **R2 Inventory correctness.** Stock never goes negative. An order proceeds only if every line can be reserved; otherwise it is rejected and holds no partial reservation.
- **R3 Payment and cancellation.** Simulate success, failure and delay. Failed payment and cancellation before dispatch release reserved stock exactly once. Cancellation after dispatch is rejected. A late payment result never reactivates a cancelled order.
- **R4 Limited resources.** Only a limited number of orders are prepared at once. We choose the limit and justify how the program enforces it.
- **R5 Order tracking.** Each order's current status is visible. Payment, preparation and cancellation running at the same time never produce contradictory outcomes.
- **R6 Responsiveness and progress.** A delayed order never stops unrelated orders. No race conditions, deadlock or indefinite waiting; every simulated operation finishes or times out.
- **R7 Records and shutdown.** Final outcomes are saved to a file. On shutdown, stop accepting orders and finish or cancel accepted orders consistently before exiting.

## Required attributes

- Depth of analysis: no obvious solution; needs our own abstract model.
- Depth of knowledge: in-depth process synchronization.

## Deliverables

- Working source code and run instructions.
- A diagram of components and interactions.
- A short explanation of thread management, synchronization, resource allocation and deadlock prevention.
- Test evidence for: competing orders for the last item, payment failure, cancellation during processing, heavy demand.
- One PDF (soft copy on LMS) and the same on A4 paper (hard copy). Every sheet carries name, class, section, department and roll number of each member.

## Grading

| Part | Weight |
|---|---|
| Theoretical understanding | 10% |
| Implementation | 40% |
| Testing and analysis | 40% |
| Documentation and presentation | 10% |

Copied work gets zero, so the design, code and report must be the group's own.

## Our interpretation

- The language, interface, inventory, customer count, worker limits and policy are ours to choose, as long as each choice is justified with OS concepts.
- "Rush Hour" is the interface: a 3D view of the store driven by the real threaded core. The core is the assignment; the 3D view displays its state and sends player commands, and never decides an outcome.

## Open questions

- Does the instructor want the program run live during evaluation, or is the PDF enough? This decides how much the 3D view counts.
- Is a hand-drawn diagram expected on the A4 copy, or is a printed one fine?
- Member names and roll numbers go into the report locally only; they are never committed.
