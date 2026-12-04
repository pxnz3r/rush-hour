"""One customer order, and the rules for how its state may change.

An order moves through these states (see docs/architecture.md for the diagram):

    RECEIVED -> RESERVED -> PAID -> PREPARING -> DISPATCHED
        |           |         |         |
        v           v         v         v
    REJECTED   PAYMENT_FAILED  CANCELLED (from any state before DISPATCHED)

Every order has its OWN lock. Two threads that work on different orders never
wait for each other. Two threads that work on the SAME order (for example a
payment thread and a customer who is cancelling) take turns through this lock,
so they can never both "win".
"""

import threading
import time

# --- All the states an order can be in ---
RECEIVED = "RECEIVED"              # accepted, waiting for stock to be reserved
RESERVED = "RESERVED"              # stock is held for this order, waiting for payment
PAID = "PAID"                      # payment went through, waiting for a packing station
PREPARING = "PREPARING"            # a packer is preparing it at a station
DISPATCHED = "DISPATCHED"          # sent out. Final. Cannot be cancelled any more.
REJECTED = "REJECTED"              # not enough stock. Final.
PAYMENT_FAILED = "PAYMENT_FAILED"  # card declined or payment timed out. Final.
CANCELLED = "CANCELLED"            # cancelled before dispatch. Final.

ALL_STATES = [RECEIVED, RESERVED, PAID, PREPARING, DISPATCHED,
              REJECTED, PAYMENT_FAILED, CANCELLED]

# States where the order is holding reserved stock. If an order leaves one of
# these states because it failed or was cancelled, its stock must go back.
HOLDING_STATES = {RESERVED, PAID, PREPARING}

# States an order can never leave.
FINAL_STATES = {DISPATCHED, REJECTED, PAYMENT_FAILED, CANCELLED}

# The only moves allowed. Anything not listed here is a bug.
ALLOWED_MOVES = {
    RECEIVED: {RESERVED, REJECTED, CANCELLED},
    RESERVED: {PAID, PAYMENT_FAILED, CANCELLED},
    PAID: {PREPARING, CANCELLED},
    PREPARING: {DISPATCHED, CANCELLED},
    DISPATCHED: set(),
    REJECTED: set(),
    PAYMENT_FAILED: set(),
    CANCELLED: set(),
}


class Order:
    """A customer's order: which products, how many, and where it is now."""

    def __init__(self, order_id, customer, lines, payment_plan=None):
        # A unique number given by the OrderService.
        self.id = order_id
        # Name of the customer (thread) who placed it, e.g. "customer-07".
        self.customer = customer
        # What they want, e.g. {"milk": 2, "eggs": 1}.
        self.lines = dict(lines)
        # Normally None (the payment result is random). Tests can force a
        # result, e.g. ("fail", 0.1) or ("ok", 2.0) = succeed after 2 seconds.
        self.payment_plan = payment_plan

        self.state = RECEIVED
        self.reason = ""          # why it ended this way, e.g. "out of stock"

        # The order's own lock. Every state change happens while holding it.
        self.lock = threading.Lock()

        # A list of (state, time, thread name), so we can prove afterwards that
        # the order only made legal moves.
        self.history = [(RECEIVED, time.time(), threading.current_thread().name)]

    def get_state(self):
        """Read the current state safely (while holding the order's lock)."""
        with self.lock:
            return self.state

    def is_final(self):
        return self.get_state() in FINAL_STATES

    def summary(self):
        """A plain dictionary describing the order, used for files and the game."""
        with self.lock:
            return {
                "id": self.id,
                "customer": self.customer,
                "lines": dict(self.lines),
                "state": self.state,
                "reason": self.reason,
                "history": [
                    {"state": state, "time": moment, "thread": thread}
                    for (state, moment, thread) in self.history
                ],
            }
