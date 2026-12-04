"""The supermarket's stock, with ONE LOCK PER PRODUCT.

Why one lock per product (and not one big lock for everything)?
    Customers buying different products should not wait for each other.
    With one big lock, a customer buying milk would wait for a customer buying
    rice. With a lock per product, they run at the same time.

How we avoid deadlock:
    An order may need several product locks at once (e.g. milk AND eggs).
    If thread A takes milk then waits for eggs, while thread B takes eggs then
    waits for milk, both wait forever. That is a deadlock (a "circular wait").
    We prevent it by ALWAYS taking product locks in alphabetical order.
    Then A and B both take "eggs" first, so one simply waits for the other.

All-or-nothing reservation (requirement R2):
    We lock every product the order needs, CHECK all of them first, and only
    then change the numbers. If any product is short, we change nothing.
"""

import threading
import time


class Product:
    """One product on the shelf and its counters."""

    def __init__(self, name, quantity):
        self.name = name
        self.lock = threading.Lock()
        self.initial = quantity     # stock at the start (never changes)
        self.available = quantity   # free to be reserved
        self.reserved = 0           # held by orders that are not dispatched yet
        self.dispatched = 0         # sold and sent out
        self.restocked = 0          # units added later by restock()
        # The lowest "available" value ever seen. If this ever goes below
        # zero we oversold (invariant I1). With the locks it never does.
        self.lowest_available = quantity
        # Name of the thread holding this product's lock right now, or None.
        # Only used to SHOW lock ownership in the game. It changes nothing.
        self.holder = None


class Inventory:
    """All products, plus the operations orders need."""

    def __init__(self, stock, unsafe=False):
        # stock is a dict like {"milk": 12, "eggs": 8}
        self.products = {}
        for name, quantity in stock.items():
            self.products[name] = Product(name, quantity)
        # unsafe=True turns the locks OFF. It exists ONLY for scenario T12,
        # which shows what goes wrong without synchronization. Never use it
        # anywhere else.
        self.unsafe = unsafe

    # ------------------------------------------------------------------ helpers

    def _sorted_products(self, lines):
        """The products an order needs, in alphabetical order (the lock order)."""
        names = sorted(lines.keys())
        products = []
        for name in names:
            products.append(self.products[name])
        return products

    def _lock_all(self, products):
        """Take every product lock, in the given (alphabetical) order."""
        if self.unsafe:
            return
        thread_name = threading.current_thread().name
        for product in products:
            product.lock.acquire()
            product.holder = thread_name

    def _unlock_all(self, products):
        """Give back every lock, in the reverse order we took them."""
        if self.unsafe:
            return
        for product in reversed(products):
            product.holder = None
            product.lock.release()

    def knows(self, name):
        return name in self.products

    # --------------------------------------------------------------- operations

    def reserve_all(self, lines):
        """Try to reserve EVERY line of an order. Returns True or False.

        Either all quantities are reserved, or nothing changes at all.
        """
        for name in lines:
            if name not in self.products:
                return False  # unknown product: reject the whole order

        products = self._sorted_products(lines)
        self._lock_all(products)
        try:
            # Step 1: CHECK every product before changing anything.
            for product in products:
                if product.available < lines[product.name]:
                    return False  # one is short -> reject, nothing was changed

            if self.unsafe:
                # Only in T12: pause between "check" and "update" so other
                # threads can sneak in. This is exactly the race condition
                # the locks prevent.
                time.sleep(0.001)

            # Step 2: every product has enough, so now reserve them all.
            for product in products:
                quantity = lines[product.name]
                product.available = product.available - quantity
                product.reserved = product.reserved + quantity
                product.lowest_available = min(product.lowest_available, product.available)
            return True
        finally:
            # "finally" makes sure the locks are released even on an early return.
            self._unlock_all(products)

    def release(self, lines):
        """Give an order's reserved stock back to the shelf.

        The OrderService makes sure this is called AT MOST ONCE per order.
        """
        products = self._sorted_products(lines)
        self._lock_all(products)
        try:
            for product in products:
                quantity = lines[product.name]
                product.reserved = product.reserved - quantity
                product.available = product.available + quantity
        finally:
            self._unlock_all(products)

    def commit(self, lines):
        """The order was dispatched: its reserved units are now sold."""
        products = self._sorted_products(lines)
        self._lock_all(products)
        try:
            for product in products:
                quantity = lines[product.name]
                product.reserved = product.reserved - quantity
                product.dispatched = product.dispatched + quantity
        finally:
            self._unlock_all(products)

    def restock(self, name, quantity):
        """Add new units of a product (used by the game)."""
        product = self.products[name]
        self._lock_all([product])
        try:
            product.available = product.available + quantity
            product.restocked = product.restocked + quantity
        finally:
            self._unlock_all([product])

    # ------------------------------------------------------------ for observers

    def snapshot(self):
        """A copy of every product's numbers (each read under its own lock)."""
        result = []
        for name in sorted(self.products):
            product = self.products[name]
            if not self.unsafe:
                product.lock.acquire()
            try:
                result.append({
                    "name": product.name,
                    "initial": product.initial,
                    "available": product.available,
                    "reserved": product.reserved,
                    "dispatched": product.dispatched,
                    "restocked": product.restocked,
                    "lowest_available": product.lowest_available,
                })
            finally:
                if not self.unsafe:
                    product.lock.release()
        return result

    def lock_holders(self):
        """Which thread holds each product lock right now (for the game's X-ray view).

        Read without locking on purpose: we only want a picture of the moment,
        and taking the lock here would hide the real holder.
        """
        holders = {}
        for name, product in self.products.items():
            holders[name] = product.holder
        return holders
