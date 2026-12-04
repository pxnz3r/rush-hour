"""The status board: one place where every thread reports what happened.

Worker threads write to the board. Observers (the console view, the game,
the tests) only READ from the board. Observers never touch orders or stock
directly, so a slow observer can never slow down the real work.

The board has one lock, `self.lock`. It is the LAST lock in our lock order:
a thread may already hold an order lock or product locks when it writes to the
board, but while holding the board lock it never takes any other lock.
That rule is part of how we prevent deadlock.

The board also has a CONDITION VARIABLE (`self.changed`). Any thread can sleep
on it until something it cares about happens ("wait until order 5 is
DISPATCHED"), instead of checking again and again in a busy loop.
"""

import threading
import time

from rushhour.order import FINAL_STATES, PREPARING


class StatusBoard:
    def __init__(self):
        self.lock = threading.Lock()
        # A condition variable built on the board lock. notify_all() wakes up
        # every thread that is waiting in wait_until().
        self.changed = threading.Condition(self.lock)

        self.start_time = time.time()
        self.events = []          # every event, in order (the event log)
        self.next_seq = 1         # sequence number for the next event

        self.state_of = {}        # order id -> current state (a copy for readers)
        self.open_orders = 0      # orders that are not in a final state yet
        self.preparing_now = 0    # orders in PREPARING right now
        self.max_preparing = 0    # the most that were ever PREPARING at once (I6)
        self.stations_busy = {}   # packer thread name -> order id at its station
        self.waiting_for_station = 0     # packers waiting on the semaphore now
        self.ever_waited_for_station = 0 # how many times a packer had to wait
        self.release_count = {}   # order id -> how many times its stock was released (I5)
        self.worker_status = {}   # thread name -> what it is doing, e.g. "paying #12"
        self.last_progress = time.time()  # when any order last changed state
        self.stalls = 0           # how many times the watchdog saw no progress (I7)
        self.problems = []        # invariant problems found while running

    # ------------------------------------------------------------- writing

    def _add_event(self, kind, order_id, detail):
        """Append one event. The caller must already hold self.lock."""
        event = {
            "seq": self.next_seq,
            "t": round(time.time() - self.start_time, 4),
            "thread": threading.current_thread().name,
            "kind": kind,
            "order": order_id,
            "detail": detail,
        }
        self.next_seq = self.next_seq + 1
        self.events.append(event)

    def record_event(self, kind, order_id=None, detail=""):
        """Log something that is not a state change, e.g. 'cancel_rejected'."""
        with self.lock:
            self._add_event(kind, order_id, detail)
            self.changed.notify_all()

    def record_new_order(self, order):
        with self.lock:
            self.state_of[order.id] = order.state
            self.open_orders = self.open_orders + 1
            self._add_event("received", order.id, str(order.lines))
            self.changed.notify_all()

    def record_transition(self, order_id, old_state, new_state, reason, released):
        """Log a state change. Called by OrderService while it holds the order's lock."""
        with self.lock:
            self.state_of[order_id] = new_state
            self.last_progress = time.time()

            if new_state == PREPARING:
                self.preparing_now = self.preparing_now + 1
                self.max_preparing = max(self.max_preparing, self.preparing_now)
            if old_state == PREPARING:
                self.preparing_now = self.preparing_now - 1

            if new_state in FINAL_STATES:
                self.open_orders = self.open_orders - 1

            detail = old_state + " -> " + new_state
            if reason:
                detail = detail + " (" + reason + ")"
            self._add_event(new_state.lower(), order_id, detail)

            if released:
                count = self.release_count.get(order_id, 0) + 1
                self.release_count[order_id] = count
                self._add_event("stock_released", order_id, "release number " + str(count))

            self.changed.notify_all()

    def set_worker(self, name, doing):
        """A worker thread says what it is doing (shown in the game)."""
        with self.lock:
            self.worker_status[name] = doing

    def station_taken(self, packer, order_id):
        with self.lock:
            self.stations_busy[packer] = order_id
            self._add_event("station_taken", order_id, packer)
            self.changed.notify_all()

    def station_freed(self, packer, order_id):
        with self.lock:
            self.stations_busy.pop(packer, None)
            self._add_event("station_freed", order_id, packer)
            self.changed.notify_all()

    def waiting_for_station_changed(self, change):
        """change is +1 when a packer starts waiting on the semaphore, -1 when it stops."""
        with self.lock:
            self.waiting_for_station = self.waiting_for_station + change
            if change > 0:
                self.ever_waited_for_station = self.ever_waited_for_station + 1

    def check_for_stall(self, stall_after):
        """Called by the watchdog. Returns True if the system seems stuck.

        "Stuck" means: some orders are still open, but NO order has changed
        state for `stall_after` seconds. In a deadlock that is exactly what
        you would see, because every thread would be waiting forever.
        """
        with self.lock:
            quiet_for = time.time() - self.last_progress
            if self.open_orders > 0 and quiet_for > stall_after:
                self.stalls = self.stalls + 1
                text = f"no progress for {quiet_for:.1f} s with {self.open_orders} open orders"
                self.problems.append(text)
                self._add_event("stall", None, text)
                # Start counting again so one stall is not reported every tick.
                self.last_progress = time.time()
                return True
            return False

    def add_problem(self, text):
        with self.lock:
            self.problems.append(text)
            self._add_event("problem", None, text)

    # ------------------------------------------------------------- reading

    def wait_until(self, check, timeout):
        """Sleep until check() returns True, or until `timeout` seconds pass.

        check() runs while we hold the board lock, so it may read board fields
        but must NOT take any other lock. Returns True if check() became True.
        """
        with self.changed:
            return self.changed.wait_for(check, timeout)

    def wait_for_state(self, order_id, states, timeout):
        """Wait until an order reaches one of `states`. Returns True if it did."""
        def reached():
            return self.state_of.get(order_id) in states
        return self.wait_until(reached, timeout)

    def wait_all_final(self, timeout):
        """Wait until no order is open any more. Returns True if that happened."""
        def all_done():
            return self.open_orders == 0
        return self.wait_until(all_done, timeout)

    def events_since(self, seq):
        """Copies of every event with a sequence number greater than `seq`."""
        with self.lock:
            # Events are stored in seq order starting at 1, so event number N
            # sits at list position N - 1.
            start = max(seq, 0)
            return [dict(event) for event in self.events[start:]]

    def counters(self):
        """A copy of the board's numbers."""
        with self.lock:
            return {
                "open_orders": self.open_orders,
                "preparing_now": self.preparing_now,
                "max_preparing": self.max_preparing,
                "stations_busy": dict(self.stations_busy),
                "waiting_for_station": self.waiting_for_station,
                "ever_waited_for_station": self.ever_waited_for_station,
                "worker_status": dict(self.worker_status),
                "stalls": self.stalls,
                "problems": list(self.problems),
                "release_count": dict(self.release_count),
                "last_seq": self.next_seq - 1,
                "uptime": round(time.time() - self.start_time, 3),
            }
