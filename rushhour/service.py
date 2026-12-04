"""The OrderService: the threads, queues and semaphore that run the supermarket.

How an order travels (a "pipeline" of three stages, each with its own threads):

    submit()  ->  intake_queue  ->  [reservation threads x4]
                                       reserve all stock or reject
              ->  payment_queue ->  [payment threads x8]
                                       talk to the fake bank (with a timeout)
              ->  ready_queue   ->  [packing threads x6]
                                       wait for 1 of 3 packing stations (SEMAPHORE),
                                       prepare, dispatch

Why separate stages with their own threads?
    A slow payment only blocks ONE payment thread. Reservation and packing
    threads keep working on other orders, so a delayed order never stops
    unrelated orders (requirement R6).

THE LOCK ORDER (how we prevent deadlock):
    order.lock  ->  product locks (alphabetical)  ->  board.lock
    orders_lock ->  board.lock
    A thread only ever takes locks from left to right, never right to left.
    So a circle of threads each waiting for the next one can never form.
    Also: no thread waits on a queue, the semaphore, or a sleep while holding
    any lock.

Every waiting call has a timeout, so every thread wakes up regularly and can
notice that it should stop. Nothing waits forever.
"""

import queue
import random
import threading
import time

from rushhour.board import StatusBoard
from rushhour.config import DEFAULT_STOCK, Settings
from rushhour.inventory import Inventory
from rushhour.order import (
    ALLOWED_MOVES,
    CANCELLED,
    DISPATCHED,
    FINAL_STATES,
    HOLDING_STATES,
    PAID,
    PAYMENT_FAILED,
    PREPARING,
    RECEIVED,
    REJECTED,
    RESERVED,
    Order,
)
from rushhour.payment import run_payment


class OrderService:
    def __init__(self, stock=None, settings=None, unsafe=False):
        if settings is None:
            settings = Settings()
        if stock is None:
            stock = DEFAULT_STOCK
        self.settings = settings
        self.inventory = Inventory(stock, unsafe=unsafe)
        self.board = StatusBoard()

        # All orders ever submitted, by id. Protected by orders_lock.
        self.orders = {}
        self.orders_lock = threading.Lock()
        self.next_id = 1
        self.accepting = True  # becomes False when shutdown starts

        # The three work queues. queue.Queue is already thread-safe:
        # it has its own lock and condition variables inside.
        self.intake_queue = queue.Queue(maxsize=settings.intake_queue_size)
        self.payment_queue = queue.Queue()
        self.ready_queue = queue.Queue()

        # The limited resource: 3 packing stations. A BoundedSemaphore is a
        # counter that starts at 3. acquire() takes one station (and waits if
        # all 3 are busy); release() gives it back. "Bounded" means releasing
        # more than 3 raises an error, which would catch a bug in our code.
        self.stations = threading.BoundedSemaphore(settings.packing_stations)

        # Set once at the very end of shutdown: tells every worker to exit.
        self.stop_event = threading.Event()
        self.threads = []
        self.running = False

    # =================================================================
    # Starting the threads
    # =================================================================

    def start(self):
        """Create and start every worker thread."""
        for number in range(1, self.settings.reservation_workers + 1):
            self._start_thread(f"reserver-{number}", self._reservation_worker)
        for number in range(1, self.settings.payment_workers + 1):
            self._start_thread(f"payer-{number}", self._payment_worker)
        for number in range(1, self.settings.packing_workers + 1):
            self._start_thread(f"packer-{number}", self._packing_worker)
        self._start_thread("watchdog", self._watchdog)
        self.running = True
        return self

    def _start_thread(self, name, target):
        # daemon=True means a forgotten thread can't keep Python alive forever.
        # We still stop and join every thread properly in shutdown().
        thread = threading.Thread(target=target, name=name, daemon=True)
        self.threads.append(thread)
        thread.start()

    # =================================================================
    # What customers can do
    # =================================================================

    def submit(self, customer, lines, payment_plan=None):
        """Place an order. Returns (order_id, message).

        message is "ACCEPTED", "INVALID", "SHUTDOWN_REJECTED" or "REJECTED".
        """
        # Check the order makes sense before giving it an id.
        if not lines:
            return None, "INVALID"
        for name, quantity in lines.items():
            if not self.inventory.knows(name):
                return None, "INVALID"
            if isinstance(quantity, bool) or not isinstance(quantity, int) or quantity <= 0:
                return None, "INVALID"

        with self.orders_lock:
            # Checking "accepting" and adding the order happen under the same
            # lock as shutdown's "accepting = False". So an order is either
            # fully accepted before shutdown, or rejected. Never half.
            if not self.accepting:
                return None, "SHUTDOWN_REJECTED"
            order_id = self.next_id            # unique id (requirement R1)
            self.next_id = self.next_id + 1
            order = Order(order_id, customer, lines, payment_plan)
            self.orders[order_id] = order
            self.board.record_new_order(order)

        # Put it in the intake queue OUTSIDE the lock: if the queue is full we
        # might wait, and we never wait while holding a lock.
        try:
            self.intake_queue.put(order, timeout=1.0)
        except queue.Full:
            self._change_state(order, {RECEIVED}, REJECTED, "store too busy")
            return order_id, "REJECTED"
        return order_id, "ACCEPTED"

    def cancel(self, order_id, reason="cancelled by customer"):
        """Cancel an order. Returns "CANCELLED", "CANCEL_REJECTED",
        "ALREADY_FINAL" or "NOT_FOUND"."""
        order = self.get_order(order_id)
        if order is None:
            return "NOT_FOUND"

        with order.lock:
            if order.state == DISPATCHED:
                # Too late: the order has left the store (requirement R3).
                self.board.record_event("cancel_rejected", order_id, "already dispatched")
                return "CANCEL_REJECTED"
            if order.state in FINAL_STATES:
                self.board.record_event("cancel_ignored", order_id, "already " + order.state)
                return "ALREADY_FINAL"
            # Any other state can be cancelled right now. If the order was
            # holding stock, _set_state gives it back. A payment or packing
            # thread still working on this order will see CANCELLED and stop.
            self._set_state(order, CANCELLED, reason)
            return "CANCELLED"

    def restock(self, product, quantity):
        """Add units of a product (used by the game)."""
        self.inventory.restock(product, quantity)
        self.board.record_event("restocked", None, f"{product} +{quantity}")

    def get_order(self, order_id):
        with self.orders_lock:
            return self.orders.get(order_id)

    def all_orders(self):
        """A copy of the list of every order (safe to loop over)."""
        with self.orders_lock:
            return list(self.orders.values())

    # =================================================================
    # Changing an order's state: the ONLY place it happens
    # =================================================================

    def _set_state(self, order, new_state, reason=""):
        """Move an order to a new state. The caller MUST hold order.lock.

        This one function is why stock is released EXACTLY ONCE:
        - stock is released only when an order leaves a "holding" state
          (RESERVED, PAID, PREPARING) because it failed or was cancelled;
        - an order can leave a state only once, because the move happens
          under the order's lock and the old state is checked first.
        """
        old_state = order.state
        if new_state not in ALLOWED_MOVES[old_state]:
            # This can only happen if our own code has a bug, so fail loudly.
            raise RuntimeError(f"illegal move for order {order.id}: {old_state} -> {new_state}")

        order.state = new_state
        order.reason = reason
        order.history.append((new_state, time.time(), threading.current_thread().name))

        released = False
        if old_state in HOLDING_STATES and new_state in (PAYMENT_FAILED, CANCELLED):
            self.inventory.release(order.lines)   # give the stock back
            released = True
        if new_state == DISPATCHED:
            self.inventory.commit(order.lines)    # the units are sold

        self.board.record_transition(order.id, old_state, new_state, reason, released)

    def _change_state(self, order, allowed_from, new_state, reason=""):
        """Move to new_state ONLY IF the order is currently in allowed_from.

        This is a "compare-and-set": check and change happen together under
        the lock, so two threads can't both succeed. Returns True if we moved.
        Example: a payment thread calls _change_state(order, {RESERVED}, PAID).
        If the customer cancelled a moment earlier, the state is CANCELLED,
        the check fails, and the late payment changes nothing.
        """
        with order.lock:
            if order.state not in allowed_from:
                return False
            self._set_state(order, new_state, reason)
            return True

    # =================================================================
    # The worker threads
    # =================================================================

    def _next_from(self, work_queue):
        """Wait for the next order in a queue, but never forever.

        Returns the order, or None if we should stop. Wakes up every
        poll_interval seconds to check the stop flag.
        """
        while not self.stop_event.is_set():
            try:
                return work_queue.get(timeout=self.settings.poll_interval)
            except queue.Empty:
                continue  # nothing yet; check the stop flag and wait again
        return None

    def _reservation_worker(self):
        me = threading.current_thread().name
        while True:
            self.board.set_worker(me, "idle")
            order = self._next_from(self.intake_queue)
            if order is None:
                return  # shutting down
            self.board.set_worker(me, f"reserving #{order.id}")

            reserved = False
            with order.lock:
                # The customer may have cancelled while the order was queued.
                if order.state == RECEIVED:
                    # We hold the order lock while reserving, so a cancel
                    # can't slip in between "stock reserved" and "state
                    # changed" (which would leak the stock).
                    if self.inventory.reserve_all(order.lines):
                        self._set_state(order, RESERVED)
                        reserved = True
                    else:
                        self._set_state(order, REJECTED, "not enough stock")

            if reserved:
                self.payment_queue.put(order)

    def _payment_worker(self):
        me = threading.current_thread().name
        while True:
            self.board.set_worker(me, "idle")
            order = self._next_from(self.payment_queue)
            if order is None:
                return
            if order.get_state() != RESERVED:
                continue  # cancelled while it waited in the queue

            self.board.set_worker(me, f"paying #{order.id}")
            result = run_payment(order, self.settings)   # may take a while; no locks held

            if result == "ok":
                moved = self._change_state(order, {RESERVED}, PAID)
                if moved:
                    self.ready_queue.put(order)
            elif result == "fail":
                moved = self._change_state(order, {RESERVED}, PAYMENT_FAILED, "card declined")
            else:
                moved = self._change_state(order, {RESERVED}, PAYMENT_FAILED, "payment timed out")

            if not moved:
                # The order was cancelled while the bank was answering. The
                # bank's answer arrived too late, so we ignore it (requirement R3).
                self.board.record_event("late_payment_ignored", order.id,
                                        f"bank said {result}, but order is {order.get_state()}")

    def _packing_worker(self):
        me = threading.current_thread().name
        while True:
            self.board.set_worker(me, "idle")
            order = self._next_from(self.ready_queue)
            if order is None:
                return
            if order.get_state() != PAID:
                continue  # cancelled while it waited in the queue

            self.board.set_worker(me, f"waiting for a station (#{order.id})")
            if not self._wait_for_station(order):
                continue  # cancelled while we waited for a station

            # From here on we hold one station. The "finally" below makes sure
            # we always give it back, whatever happens.
            try:
                self.board.station_taken(me, order.id)
                if self._change_state(order, {PAID}, PREPARING):
                    self.board.set_worker(me, f"preparing #{order.id}")
                    self._prepare(order)
                    # Only dispatch if nobody cancelled during preparation.
                    # We dispatch BEFORE giving the station back, so the number
                    # of PREPARING orders can never be more than 3.
                    self._change_state(order, {PREPARING}, DISPATCHED)
            finally:
                self.board.station_freed(me, order.id)
                self.stations.release()

    def _wait_for_station(self, order):
        """Take one packing station from the semaphore. Returns True if we got one.

        We wait in short slices (with a timeout) so we can give up if the
        order is cancelled while we wait. No locks are held while waiting.
        """
        # First try without waiting at all. If a station is free, we take it
        # and nobody had to queue.
        if self.stations.acquire(blocking=False):
            return True

        # All 3 stations are busy: this packer really has to wait.
        self.board.waiting_for_station_changed(+1)
        try:
            while True:
                if self.stations.acquire(timeout=self.settings.poll_interval):
                    return True
                if order.get_state() != PAID:
                    return False
                if self.stop_event.is_set():
                    return False
        finally:
            self.board.waiting_for_station_changed(-1)

    def _prepare(self, order):
        """Prepare the order in small steps, stopping early if it is cancelled."""
        rng = random.Random(self.settings.seed * 7919 + order.id)
        low, high = self.settings.prep_step_time
        for step in range(self.settings.prep_steps):
            time.sleep(rng.uniform(low, high))
            if order.get_state() != PREPARING:
                return  # cancelled in the middle of preparation

    def _watchdog(self):
        """Every poll_interval: check the rules still hold and that work is moving."""
        reported_oversell = False
        while not self.stop_event.wait(self.settings.poll_interval):
            # Rule I1: stock never negative.
            if not reported_oversell:
                for product in self.inventory.snapshot():
                    if product["lowest_available"] < 0 or product["reserved"] < 0:
                        self.board.add_problem("stock went negative for " + product["name"])
                        reported_oversell = True
            # Rule I7: the system keeps making progress (no deadlock).
            self.board.check_for_stall(self.settings.stall_after)

    # =================================================================
    # Shutdown (requirement R7)
    # =================================================================

    def shutdown(self, out_dir=None):
        """Stop taking orders, finish or cancel every accepted order, stop the
        threads, check the rules, and write the outcomes file.

        Returns a dictionary describing what happened.
        """
        from rushhour.recorder import write_outcomes  # imported here to avoid a cycle

        # 1. Stop accepting new orders.
        with self.orders_lock:
            self.accepting = False
        self.board.record_event("shutdown_started")
        orders = self.all_orders()

        # 2. Orders that are not paid yet are cancelled now (stock goes back).
        for order in orders:
            self._change_state(order, {RECEIVED, RESERVED}, CANCELLED, "store closing")

        # 3. Paid orders get a grace period to finish being prepared.
        finished = self.board.wait_all_final(self.settings.shutdown_grace)

        # 4. Anything still not done after the grace period is cancelled.
        if not finished:
            for order in orders:
                self._change_state(order, {PAID, PREPARING}, CANCELLED,
                                   "store closed before it was ready")
            self.board.wait_all_final(self.settings.payment_timeout + 1.0)

        # 5. Tell every worker to stop, and wait for each one (with a timeout).
        self.stop_event.set()
        still_running = []
        for thread in self.threads:
            thread.join(timeout=self.settings.payment_timeout + 2.0)
            if thread.is_alive():
                still_running.append(thread.name)
        self.running = False
        self.board.record_event("shutdown_finished", None,
                                f"threads still running: {len(still_running)}")

        # 6. Check every rule one last time, then save the outcomes.
        invariants = self.check_invariants(final=True)
        files = []
        if out_dir is not None:
            files = write_outcomes(self, out_dir)

        return {
            "invariants": invariants,
            "still_running": still_running,
            "files": files,
        }

    # =================================================================
    # Checking the rules (invariants I1 to I7 from docs/test-plan.md)
    # =================================================================

    def check_invariants(self, final=False):
        """Return {"I1": {"ok": True/False, "detail": "..."}, ...}.

        final=True also checks the rules that only hold after shutdown (I3).
        """
        products = self.inventory.snapshot()
        counters = self.board.counters()
        summaries = [order.summary() for order in self.all_orders()]
        results = {}

        # I1: stock never went negative.
        bad = [p["name"] for p in products
               if p["lowest_available"] < 0 or p["reserved"] < 0]
        results["I1"] = _rule(not bad, f"negative stock: {bad}" if bad else
                              "stock never went below zero")

        # I2: no unit was created or lost.
        bad = []
        for p in products:
            if p["initial"] + p["restocked"] != p["available"] + p["reserved"] + p["dispatched"]:
                bad.append(p["name"])
        results["I2"] = _rule(not bad, f"units do not add up: {bad}" if bad else
                              "initial + restocked == available + reserved + dispatched")

        # I3: after shutdown, nothing is reserved and every order is final.
        if final:
            still_reserved = [p["name"] for p in products if p["reserved"] != 0]
            not_final = [s["id"] for s in summaries if s["state"] not in FINAL_STATES]
            ok = not still_reserved and not not_final
            results["I3"] = _rule(ok, f"reserved left: {still_reserved}, open orders: {not_final[:10]}" if not ok else
                                  "nothing reserved, every order final")

        # I4: every order only made legal moves.
        bad = []
        for s in summaries:
            states = [step["state"] for step in s["history"]]
            for i in range(1, len(states)):
                if states[i] not in ALLOWED_MOVES[states[i - 1]]:
                    bad.append(s["id"])
                    break
        results["I4"] = _rule(not bad, f"illegal moves in orders {bad[:10]}" if bad else
                              "every order followed the state machine")

        # I5: stock released exactly once for each order that needed it.
        bad = []
        for s in summaries:
            states = [step["state"] for step in s["history"]]
            held_stock = any(state in HOLDING_STATES for state in states)
            ended_badly = s["state"] in (PAYMENT_FAILED, CANCELLED)
            expected = 1 if (held_stock and ended_badly) else 0
            if counters["release_count"].get(s["id"], 0) != expected:
                bad.append(s["id"])
        results["I5"] = _rule(not bad, f"wrong release count for orders {bad[:10]}" if bad
                              else "every release happened exactly once")

        # I6: never more than the allowed number of orders being prepared.
        limit = self.settings.packing_stations
        results["I6"] = _rule(counters["max_preparing"] <= limit,
                              f"max PREPARING at once = {counters['max_preparing']} (limit {limit})")

        # I7: the watchdog never saw the system stall.
        results["I7"] = _rule(counters["stalls"] == 0,
                              f"watchdog stalls = {counters['stalls']}")
        return results

    # =================================================================
    # A picture of the whole system, for the console view and the game
    # =================================================================

    def snapshot(self, keep_final_for=3.0):
        """Everything an observer needs to draw the system right now.

        Includes open orders, plus orders that finished in the last
        `keep_final_for` seconds (so the game can animate them leaving).
        """
        now = time.time()
        orders = []
        totals = {}
        for order in self.all_orders():
            s = order.summary()
            totals[s["state"]] = totals.get(s["state"], 0) + 1
            changed_at = s["history"][-1]["time"]
            if s["state"] not in FINAL_STATES or now - changed_at <= keep_final_for:
                orders.append({
                    "id": s["id"],
                    "customer": s["customer"],
                    "lines": s["lines"],
                    "state": s["state"],
                    "reason": s["reason"],
                    "since": round(now - changed_at, 3),
                })
        counters = self.board.counters()
        return {
            "accepting": self.accepting,
            "inventory": self.inventory.snapshot(),
            "lock_holders": self.inventory.lock_holders(),
            "orders": orders,
            "totals": totals,
            "stations": {
                "total": self.settings.packing_stations,
                "busy": counters["stations_busy"],
                "waiting": counters["waiting_for_station"],
            },
            "workers": counters["worker_status"],
            "max_preparing": counters["max_preparing"],
            "problems": counters["problems"],
            "last_seq": counters["last_seq"],
            "uptime": counters["uptime"],
        }


def _rule(ok, detail):
    """Small helper: one invariant result."""
    return {"ok": bool(ok), "detail": detail}
