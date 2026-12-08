"""Console view: run the store with simulated customers and print every order's status.

Run it with:   python -m rushhour.cli [--customers 20] [--orders 10] [--fast]

This is requirement R5 (show each order's status) in plain text. It only READS
the service through snapshot() and the board's event list, so printing can
never slow the worker threads down.
"""

import argparse
import random
import threading

from rushhour.config import Settings, fast_settings
from rushhour.customers import CustomerThread, random_lines
from rushhour.order import FINAL_STATES
from rushhour.recorder import format_event
from rushhour.service import OrderService

PRINT_EVERY = 1.0         # seconds between status blocks
GIVE_UP_AFTER = 180.0     # safety limit: stop waiting for orders after this long
STATE_ORDER = ["RECEIVED", "RESERVED", "PAID", "PREPARING", "DISPATCHED",
               "REJECTED", "PAYMENT_FAILED", "CANCELLED"]


def start_customers(service, customer_count, orders_each, fast):
    """Create and start the customer threads. Returns the list of threads."""
    rng = random.Random(service.settings.seed)
    product_names = [p["name"] for p in service.inventory.snapshot()]
    # Fast mode shortens the clock, so shorten the gaps too.
    gap = 0.02 if fast else 0.3
    customers = []
    for number in range(1, customer_count + 1):
        orders = [random_lines(rng, product_names) for _ in range(orders_each)]
        # Every 4th customer changes their mind and cancels each order
        # shortly after placing it. Cancels hit orders in many different states.
        cancel_after = (0.03 if fast else 0.4) if number % 4 == 0 else None
        customer = CustomerThread(service, f"customer-{number}", orders,
                                  gap=gap, cancel_after=cancel_after)
        customers.append(customer)
        customer.start()
    return customers


def print_status(service, last_seq_printed):
    """Print one status block. Returns the newest event number that was printed."""
    snap = service.snapshot()
    print("-" * 70)
    print(f"uptime {snap['uptime']:.1f}s   accepting orders: {snap['accepting']}")

    totals = snap["totals"]
    parts = [f"{state} {totals[state]}" for state in STATE_ORDER if state in totals]
    print("orders: " + ("   ".join(parts) if parts else "none yet"))

    print(f"{'product':<14} {'available':>9} {'reserved':>9} {'dispatched':>11}")
    for product in snap["inventory"]:
        print(f"{product['name']:<14} {product['available']:>9} {product['reserved']:>9} "
              f"{product['dispatched']:>11}")

    stations = snap["stations"]
    print(f"packing stations busy: {len(stations['busy'])}/{stations['total']}   "
          f"orders waiting for a station: {stations['waiting']}")

    # Events: show only the last 5 that happened since the previous block.
    new_events = service.board.events_since(last_seq_printed)
    for event in new_events[-5:]:
        print("  " + format_event(event))
    if new_events:
        return new_events[-1]["seq"]
    return last_seq_printed


def everything_is_finished(service, customers):
    """True when every customer has placed all orders and no order is still open."""
    if any(customer.is_alive() for customer in customers):
        return False
    return service.board.counters()["open_orders"] == 0


def print_order_table(service):
    """Final list: one line per order with its final state."""
    print("\nFinal state of every order:")
    for order in sorted(service.all_orders(), key=lambda o: o.id):
        summary = order.summary()
        lines = ", ".join(f"{name} x{qty}" for name, qty in summary["lines"].items())
        reason = f"({summary['reason']})" if summary["reason"] else ""
        print(f"  #{summary['id']:<4} {summary['customer']:<12} {summary['state']:<15} "
              f"{lines} {reason}".rstrip())


def main():
    parser = argparse.ArgumentParser(description="Rush Hour console view")
    parser.add_argument("--customers", type=int, default=20)
    parser.add_argument("--orders", type=int, default=10, help="orders per customer")
    parser.add_argument("--fast", action="store_true", help="short delays")
    args = parser.parse_args()

    settings = fast_settings() if args.fast else Settings()
    service = OrderService(settings=settings).start()
    customers = start_customers(service, args.customers, args.orders, args.fast)

    last_seq_printed = 0
    waited = 0.0
    pause = threading.Event()   # never set; wait(1.0) is just a timed pause
    try:
        while waited < GIVE_UP_AFTER:
            last_seq_printed = print_status(service, last_seq_printed)
            if everything_is_finished(service, customers):
                break
            pause.wait(PRINT_EVERY)
            waited += PRINT_EVERY
    except KeyboardInterrupt:
        print("\nCtrl+C: closing the store ...")

    # Shutdown cancels any order that is not finished, writes the outcomes
    # and checks the rules. It is also what runs after Ctrl+C.
    print("\nShutting down ...")
    report = service.shutdown(out_dir="outputs")
    print_status(service, last_seq_printed)
    print_order_table(service)

    print("\nInvariants:")
    all_ok = True
    for name, result in report["invariants"].items():
        all_ok = all_ok and result["ok"]
        verdict = "ok" if result["ok"] else "FAIL"
        print(f"  {name} {verdict:<4} {result['detail']}")
    if report["still_running"]:
        all_ok = False
        print(f"  threads still running after shutdown: {report['still_running']}")

    print("\nOutcome files:")
    for path in report["files"]:
        print("  " + path)
    orders = service.all_orders()
    final_count = sum(1 for o in orders if o.summary()["state"] in FINAL_STATES)
    verdict = "ALL INVARIANTS OK" if all_ok else "SOMETHING FAILED"
    print(f"\n{len(orders)} orders, {final_count} final. {verdict}")
    raise SystemExit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
