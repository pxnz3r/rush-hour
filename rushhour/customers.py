"""Simulated customers. Each customer is its own thread that places orders.

Used by the scenarios, the console view and the game bridge.
"""

import threading
import time


class CustomerThread(threading.Thread):
    """A customer who places a list of orders, one after another.

    orders:        a list of order lines, e.g. [{"milk": 1}, {"eggs": 2, "rice": 1}]
    gap:           seconds to wait between two orders
    payment_plan:  optional forced payment result for every order, e.g. ("fail", 0.1)
    start_barrier: optional threading.Barrier; if given, the customer waits at
                   it so many customers can start at exactly the same moment
    cancel_after:  optional seconds; if given, the customer cancels each order
                   that long after placing it

    After the thread finishes, self.results holds (order_id, message) pairs.
    """

    def __init__(self, service, name, orders, gap=0.0, payment_plan=None,
                 start_barrier=None, cancel_after=None):
        super().__init__(name=name, daemon=True)
        self.service = service
        self.orders = orders
        self.gap = gap
        self.payment_plan = payment_plan
        self.start_barrier = start_barrier
        self.cancel_after = cancel_after
        self.results = []

    def run(self):
        if self.start_barrier is not None:
            # Wait (at most 10 s) until every customer in the group is ready.
            self.start_barrier.wait(timeout=10)
        for lines in self.orders:
            order_id, message = self.service.submit(self.name, lines, self.payment_plan)
            self.results.append((order_id, message))
            if self.cancel_after is not None and order_id is not None:
                time.sleep(self.cancel_after)
                self.service.cancel(order_id)
            if self.gap > 0:
                time.sleep(self.gap)


def random_lines(rng, product_names, max_products=3, max_quantity=2):
    """Make a random order: 1 to max_products different products, 1 to max_quantity each."""
    how_many = rng.randint(1, min(max_products, len(product_names)))
    chosen = rng.sample(product_names, how_many)
    lines = {}
    for name in chosen:
        lines[name] = rng.randint(1, max_quantity)
    return lines
