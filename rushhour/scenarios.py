"""The test scenarios T1 to T12 from docs/test-plan.md.

Each scenario is a plain function that builds a small supermarket, runs one
situation, shuts the service down, and returns a dictionary:

    {
        "id": "T1",
        "title": "...",
        "passed": True or False,
        "checks": [("what we checked", True or False), ...],
        "metrics": {"name": value, ...},
        "events": [event dictionaries from the status board],
        "invariants": {"I1": {"ok": ..., "detail": ...}, ...},
        "settings": {the Settings used, as a dictionary},
    }

The pytest tests (tests/test_scenarios.py) call these functions, and the
command line (python -m rushhour.scenarios t1 t2 ... | all) runs them and
writes a log file for each one as evidence for the report.

Run from the command line:
    python -m rushhour.scenarios all --evidence-dir docs/evidence
    python -m rushhour.scenarios t12          (the "no locks" demonstration)
"""

import argparse
import contextlib
import dataclasses
import json
import math
import os
import random
import sys
import tempfile
import threading
import time

from rushhour.config import DEFAULT_STOCK, fast_settings
from rushhour.customers import CustomerThread, random_lines
from rushhour.inventory import Inventory
from rushhour.order import (
    CANCELLED,
    DISPATCHED,
    FINAL_STATES,
    PAID,
    PAYMENT_FAILED,
    PREPARING,
    RECEIVED,
    REJECTED,
    RESERVED,
)
from rushhour.recorder import format_event
from rushhour.service import OrderService

# =====================================================================
# Small helpers shared by all scenarios
# =====================================================================

def _stock_of_all_products(units):
    """The default product names, each with the same number of units."""
    stock = {}
    for name in DEFAULT_STOCK:
        stock[name] = units
    return stock


def _start_service(stock, settings, unsafe=False):
    service = OrderService(stock, settings, unsafe=unsafe)
    service.start()
    return service


def _product(service, name):
    """The current numbers of one product (a dictionary)."""
    for product in service.inventory.snapshot():
        if product["name"] == name:
            return product
    raise KeyError(name)


def _history_states(summary):
    """The list of states an order went through, e.g. ["RECEIVED", "REJECTED"]."""
    states = []
    for step in summary["history"]:
        states.append(step["state"])
    return states


def _time_reached(summary, state):
    """When the order first reached `state` (seconds since 1970), or None."""
    for step in summary["history"]:
        if step["state"] == state:
            return step["time"]
    return None


def _summaries(service):
    """A summary dictionary for every order, sorted by id."""
    result = []
    for order in service.all_orders():
        result.append(order.summary())
    result.sort(key=lambda summary: summary["id"])
    return result


def _count_final_states(summaries):
    """How many orders ended in each final state."""
    counts = {}
    for summary in summaries:
        state = summary["state"]
        counts[state] = counts.get(state, 0) + 1
    return counts


def _p95(values):
    """The 95th percentile: 95% of the values are at or below this number."""
    if not values:
        return 0.0
    ordered = sorted(values)
    position = math.ceil(0.95 * len(ordered)) - 1
    return ordered[position]


def _stage_p95(summaries, from_state, to_state):
    """p95 of the seconds orders spent between two states (only orders that had both)."""
    durations = []
    for summary in summaries:
        start = _time_reached(summary, from_state)
        end = _time_reached(summary, to_state)
        if start is not None and end is not None:
            durations.append(end - start)
    return round(_p95(durations), 4)


def _count_events(events, kind):
    count = 0
    for event in events:
        if event["kind"] == kind:
            count = count + 1
    return count


def _run_customers(customers, timeout=60.0):
    """Start every customer thread and wait for all of them (with a time limit).

    Returns True if every customer finished in time.
    """
    for customer in customers:
        customer.start()
    deadline = time.time() + timeout
    for customer in customers:
        customer.join(timeout=max(0.0, deadline - time.time()))
    for customer in customers:
        if customer.is_alive():
            return False
    return True


def _make_customers(service, seed, customer_count, orders_each, cancelling_customers=0,
                    gap=0.0, payment_plan=None):
    """Customers with random orders. The first few of them cancel every order.

    `cancelling_customers` customers cancel each of their orders 0.01 s after
    placing it, so roughly that share of all orders gets cancelled while it is
    being processed.
    """
    rng = random.Random(seed)
    product_names = sorted(service.inventory.products)
    customers = []
    for number in range(customer_count):
        orders = []
        for _ in range(orders_each):
            orders.append(random_lines(rng, product_names))
        cancel_after = None
        if number < cancelling_customers:
            cancel_after = 0.01
        customers.append(CustomerThread(
            service, f"customer-{number:02d}", orders, gap=gap,
            payment_plan=payment_plan, cancel_after=cancel_after))
    return customers


def _finish(scenario_id, title, service, settings, shutdown_result, checks, metrics):
    """Build the result dictionary: scenario checks plus the shared checks.

    The shared checks are: no thread was left running, and every invariant
    I1 to I7 (shutdown ran check_invariants with final=True, so I3 is included).
    """
    all_checks = list(checks)
    all_checks.append(("every worker thread stopped (still_running is empty)",
                       shutdown_result["still_running"] == []))
    for rule_name in sorted(shutdown_result["invariants"]):
        rule = shutdown_result["invariants"][rule_name]
        all_checks.append((f"{rule_name}: {rule['detail']}", rule["ok"]))

    passed = True
    for description, ok in all_checks:
        if not ok:
            passed = False

    return {
        "id": scenario_id,
        "title": title,
        "passed": passed,
        "checks": all_checks,
        "metrics": metrics,
        "events": service.board.events_since(0),
        "invariants": shutdown_result["invariants"],
        "settings": dataclasses.asdict(settings),
    }


def _wait_then_shutdown(service, out_dir, wait_seconds=15.0):
    """Let every order reach a final state on its own, then shut down.

    Shutdown cancels orders that are not paid yet, so scenarios that want to
    watch an order finish naturally must wait first.
    """
    service.board.wait_all_final(wait_seconds)
    return service.shutdown(out_dir=out_dir)


# =====================================================================
# T1: the last item race
# =====================================================================

def t1_last_item_race(out_dir=None):
    """T1: 50 customers fight for the last unit of one product.

    Proves: only one customer gets the last item and stock never goes negative
    (R1 unique orders and no overselling, R2 reserve under a lock).
    All 50 customers wait on a Barrier so they place their order at the same
    moment, which makes the race as tight as possible.
    """
    settings = fast_settings()
    service = _start_service({"milk": 1}, settings)

    start_together = threading.Barrier(50)
    customers = []
    for number in range(50):
        customers.append(CustomerThread(
            service, f"customer-{number:02d}", [{"milk": 1}],
            payment_plan=("ok", 0.01), start_barrier=start_together))
    all_finished = _run_customers(customers, timeout=30)

    shutdown_result = _wait_then_shutdown(service, out_dir)

    summaries = _summaries(service)
    ever_reserved = 0
    rejected = 0
    for summary in summaries:
        if RESERVED in _history_states(summary):
            ever_reserved = ever_reserved + 1
        if summary["state"] == REJECTED:
            rejected = rejected + 1
    milk = _product(service, "milk")

    checks = [
        ("all 50 customer threads finished", all_finished),
        ("50 orders were created (unique ids)", len(summaries) == 50),
        ("exactly one order ever had RESERVED in its history", ever_reserved == 1),
        ("49 orders ended REJECTED", rejected == 49),
        ("lowest_available never went below 0", milk["lowest_available"] >= 0),
        ("the one unit was sold (dispatched == 1)", milk["dispatched"] == 1),
    ]
    metrics = {"orders": len(summaries), "ever_reserved": ever_reserved, "rejected": rejected}
    return _finish("T1", "Last item race (50 customers, 1 unit)", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T2: all or nothing
# =====================================================================

def t2_all_or_nothing(out_dir=None):
    """T2: an order with one short product reserves nothing at all.

    Proves: reservation is all-or-nothing (R2). The order asks for 2 bread
    (in stock) and 5 eggs (only 3 in stock). It must be rejected, and the
    bread must not be touched, not even for a moment.
    """
    settings = fast_settings()
    service = _start_service({"bread": 5, "eggs": 3}, settings)

    order_id, message = service.submit("customer-00", {"bread": 2, "eggs": 5}, ("ok", 0.01))
    service.board.wait_for_state(order_id, FINAL_STATES, 5)

    shutdown_result = _wait_then_shutdown(service, out_dir)

    order_summary = service.get_order(order_id).summary()
    bread = _product(service, "bread")
    eggs = _product(service, "eggs")
    events = service.board.events_since(0)
    reserved_events = _count_events(events, "reserved")

    checks = [
        ("the order was accepted for processing", message == "ACCEPTED"),
        ("the order ended REJECTED", order_summary["state"] == REJECTED),
        ("bread available is still 5", bread["available"] == 5),
        ("bread was never reserved (lowest_available still 5)", bread["lowest_available"] == 5),
        ("eggs available is still 3", eggs["available"] == 3),
        ("no 'reserved' event exists at all", reserved_events == 0),
    ]
    metrics = {"bread_available": bread["available"], "eggs_available": eggs["available"]}
    return _finish("T2", "All-or-nothing reservation", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T3: payment failure
# =====================================================================

def t3_payment_failure(out_dir=None):
    """T3: a declined payment gives the reserved stock back exactly once.

    Proves: failed payment ends in PAYMENT_FAILED and releases stock (R3).
    """
    settings = fast_settings()
    service = _start_service({"milk": 5}, settings)

    order_id, message = service.submit("customer-00", {"milk": 2}, ("fail", 0.02))
    service.board.wait_for_state(order_id, FINAL_STATES, 5)

    shutdown_result = _wait_then_shutdown(service, out_dir)

    order_summary = service.get_order(order_id).summary()
    milk = _product(service, "milk")
    events = service.board.events_since(0)
    release_events = _count_events(events, "stock_released")
    release_count = service.board.counters()["release_count"].get(order_id, 0)

    checks = [
        ("the order was accepted for processing", message == "ACCEPTED"),
        ("the order ended PAYMENT_FAILED", order_summary["state"] == PAYMENT_FAILED),
        ("milk available is back to 5", milk["available"] == 5),
        ("milk reserved is back to 0", milk["reserved"] == 0),
        ("exactly one stock_released event", release_events == 1),
        ("release count for the order is 1", release_count == 1),
    ]
    metrics = {"milk_available": milk["available"], "release_events": release_events}
    return _finish("T3", "Payment failure releases stock", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T4: payment timeout does not block other orders
# =====================================================================

def t4_payment_timeout(out_dir=None):
    """T4: a payment that answers after the timeout fails, and others keep going.

    Proves: a slow payment is cut off at the timeout (R3) and only blocks one
    payment thread, so other orders are still dispatched meanwhile (R6).
    The bank would take 6 s but the timeout is shorter, so the slow order
    must end PAYMENT_FAILED "payment timed out".
    """
    timeout_seconds = 1.0
    settings = fast_settings(payment_timeout=timeout_seconds)
    service = _start_service(_stock_of_all_products(100), settings)

    slow_id, _ =service.submit("slow-customer", {"milk": 1}, ("ok", 6.0))

    normal_ids = []
    rng = random.Random(4)
    product_names = sorted(service.inventory.products)
    for _ in range(20):
        order_id, _ = service.submit("customer-00", random_lines(rng, product_names),
                                           ("ok", 0.01))
        normal_ids.append(order_id)

    shutdown_result = _wait_then_shutdown(service, out_dir)

    slow_summary = service.get_order(slow_id).summary()
    slow_failed_at = _time_reached(slow_summary, PAYMENT_FAILED)
    slow_started_at = _time_reached(slow_summary, RECEIVED)

    dispatched_before_slow_failed = 0
    normal_dispatched = 0
    for order_id in normal_ids:
        summary = service.get_order(order_id).summary()
        dispatched_at = _time_reached(summary, DISPATCHED)
        if dispatched_at is not None:
            normal_dispatched = normal_dispatched + 1
            if slow_failed_at is not None and dispatched_at < slow_failed_at:
                dispatched_before_slow_failed = dispatched_before_slow_failed + 1

    seconds_to_fail = 0.0
    if slow_failed_at is not None:
        seconds_to_fail = slow_failed_at - slow_started_at

    checks = [
        ("the slow order ended PAYMENT_FAILED", slow_summary["state"] == PAYMENT_FAILED),
        ("its reason is 'payment timed out'", slow_summary["reason"] == "payment timed out"),
        ("it failed after about the timeout (not after the 6 s the bank wanted)",
         timeout_seconds - 0.1 <= seconds_to_fail <= timeout_seconds + 1.5),
        ("some normal orders were DISPATCHED before the slow one failed",
         dispatched_before_slow_failed >= 1),
        ("all 20 normal orders were dispatched", normal_dispatched == 20),
    ]
    metrics = {
        "slow_order_seconds_to_fail": round(seconds_to_fail, 3),
        "normal_dispatched_before_slow_failed": dispatched_before_slow_failed,
    }
    return _finish("T4", "Payment timeout (slow payment 6 s, timeout 1 s)", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T5: cancel during payment, then the bank says yes
# =====================================================================

def t5_cancel_during_payment(out_dir=None):
    """T5: cancelling while the bank is thinking wins; the late "ok" is ignored.

    Proves: the order lock decides a single winner between the cancel and the
    payment thread (R3, R5). The order must never reach PAID, the stock must
    be released once, and a late_payment_ignored event must be logged.
    """
    # The timeout is longer than the 0.4 s payment, so the bank DOES answer "ok"
    # (late), instead of timing out. That is the situation we want to test.
    settings = fast_settings(payment_timeout=2.0)
    service = _start_service({"milk": 5}, settings)

    order_id, _ = service.submit("customer-00", {"milk": 1}, ("ok", 0.4))
    reached_reserved = service.board.wait_for_state(order_id, {RESERVED}, 5)
    time.sleep(0.1)   # the payment thread is now in the middle of its 0.4 s wait
    cancel_result = service.cancel(order_id)

    # shutdown waits for every thread, including the payment thread that is
    # still sleeping, so the late_payment_ignored event exists afterwards.
    shutdown_result = _wait_then_shutdown(service, out_dir)

    order_summary = service.get_order(order_id).summary()
    milk = _product(service, "milk")
    events = service.board.events_since(0)
    release_count = service.board.counters()["release_count"].get(order_id, 0)

    checks = [
        ("the order reached RESERVED before the cancel", reached_reserved),
        ("cancel returned CANCELLED", cancel_result == "CANCELLED"),
        ("final state is CANCELLED", order_summary["state"] == CANCELLED),
        ("PAID never appears in the order's history", PAID not in _history_states(order_summary)),
        ("a late_payment_ignored event was logged",
         _count_events(events, "late_payment_ignored") == 1),
        ("stock was released exactly once", release_count == 1),
        ("milk available is back to 5", milk["available"] == 5),
    ]
    metrics = {"release_count": release_count, "milk_available": milk["available"]}
    return _finish("T5", "Cancel during payment, then late payment success", service,
                   settings, shutdown_result, checks, metrics)


# =====================================================================
# T6: cancel during preparation
# =====================================================================

def t6_cancel_during_preparation(out_dir=None):
    """T6: cancelling a half-prepared order frees its station and its stock.

    Proves: preparation can be interrupted (R3), the packing station goes back
    to the semaphore (R4), and stock is released once (R5).
    Preparation is slow here (5 steps of 0.05 s) so we can cancel in the middle.
    """
    settings = fast_settings(prep_step_time=(0.05, 0.05))
    service = _start_service({"milk": 5}, settings)

    order_id, _ = service.submit("customer-00", {"milk": 1}, ("ok", 0.01))
    reached_preparing = service.board.wait_for_state(order_id, {PREPARING}, 5)
    time.sleep(0.08)   # about 1.5 of the 5 steps have passed
    cancel_result = service.cancel(order_id)

    shutdown_result = _wait_then_shutdown(service, out_dir)

    order_summary = service.get_order(order_id).summary()
    milk = _product(service, "milk")
    counters = service.board.counters()
    release_count = counters["release_count"].get(order_id, 0)

    checks = [
        ("the order reached PREPARING before the cancel", reached_preparing),
        ("cancel returned CANCELLED", cancel_result == "CANCELLED"),
        ("final state is CANCELLED", order_summary["state"] == CANCELLED),
        ("PREPARING appears in the order's history", PREPARING in _history_states(order_summary)),
        ("no packing station is busy at the end", counters["stations_busy"] == {}),
        ("stock was released exactly once", release_count == 1),
        ("milk available is back to 5", milk["available"] == 5),
    ]
    metrics = {"release_count": release_count, "stations_busy": len(counters["stations_busy"])}
    return _finish("T6", "Cancel during preparation", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T7: cancel after dispatch
# =====================================================================

def t7_cancel_after_dispatch(out_dir=None):
    """T7: an order that has left the store cannot be cancelled.

    Proves: DISPATCHED is final (R3). The cancel is answered with
    CANCEL_REJECTED and neither the order nor the stock changes.
    """
    settings = fast_settings()
    service = _start_service({"milk": 5}, settings)

    order_id, _ = service.submit("customer-00", {"milk": 2}, ("ok", 0.01))
    reached_dispatched = service.board.wait_for_state(order_id, {DISPATCHED}, 5)

    stock_before = _product(service, "milk")
    cancel_result = service.cancel(order_id)
    stock_after = _product(service, "milk")

    shutdown_result = _wait_then_shutdown(service, out_dir)

    order_summary = service.get_order(order_id).summary()
    events = service.board.events_since(0)

    checks = [
        ("the order reached DISPATCHED", reached_dispatched),
        ("cancel returned CANCEL_REJECTED", cancel_result == "CANCEL_REJECTED"),
        ("the order is still DISPATCHED", order_summary["state"] == DISPATCHED),
        ("stock numbers did not change", stock_before == stock_after),
        ("milk dispatched is 2", stock_after["dispatched"] == 2),
        ("a cancel_rejected event was logged", _count_events(events, "cancel_rejected") == 1),
    ]
    metrics = {"milk_dispatched": stock_after["dispatched"]}
    return _finish("T7", "Cancel after dispatch is rejected", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T8: opposing lock order (tested on the Inventory alone)
# =====================================================================

def t8_opposing_lock_order(out_dir=None):
    """T8: orders that list the same two products in opposite order do not deadlock.

    Proves: taking product locks in alphabetical order prevents the circular
    wait (R6). Half the threads ask for {X, Y} and half for {Y, X}. If the
    inventory locked them in the order given, two threads could each hold one
    lock and wait forever for the other. We join with a timeout, so a
    deadlock shows up as "threads did not finish" instead of hanging the test.
    This scenario uses the Inventory directly, so there is no OrderService.
    """
    iterations_per_thread = 250
    threads_per_direction = 4     # 4 + 4 threads x 250 = 2000 reserve/release pairs each way
    initial_units = 1000          # far more than the threads can ever hold at once

    inventory = Inventory({"X": initial_units, "Y": initial_units})
    failed_reservations = []      # list.append is safe from several threads

    def hammer(lines):
        for _ in range(iterations_per_thread):
            if inventory.reserve_all(lines):
                inventory.release(lines)
            else:
                failed_reservations.append(1)

    threads = []
    for number in range(threads_per_direction):
        threads.append(threading.Thread(
            target=hammer, args=({"X": 1, "Y": 1},), name=f"x-then-y-{number}", daemon=True))
        threads.append(threading.Thread(
            target=hammer, args=({"Y": 1, "X": 1},), name=f"y-then-x-{number}", daemon=True))

    started = time.time()
    for thread in threads:
        thread.start()
    deadline = started + 30.0
    for thread in threads:
        thread.join(timeout=max(0.0, deadline - time.time()))
    seconds = time.time() - started

    stuck = []
    for thread in threads:
        if thread.is_alive():
            stuck.append(thread.name)

    products = {}
    for product in inventory.snapshot():
        products[product["name"]] = product

    checks = [
        ("all 8 threads finished within 30 s", stuck == []),
        ("no reservation failed (stock is plentiful)", failed_reservations == []),
        ("X available is back to its initial value", products["X"]["available"] == initial_units),
        ("Y available is back to its initial value", products["Y"]["available"] == initial_units),
        ("X and Y reserved are 0", products["X"]["reserved"] == 0 and products["Y"]["reserved"] == 0),
        ("stock never went below zero",
         products["X"]["lowest_available"] >= 0 and products["Y"]["lowest_available"] >= 0),
    ]
    passed = True
    for description, ok in checks:
        if not ok:
            passed = False
    return {
        "id": "T8",
        "title": "Opposing lock order (2000 pairs each way)",
        "passed": passed,
        "checks": checks,
        "metrics": {"seconds": round(seconds, 3), "threads_stuck": len(stuck)},
        "events": [],
        "invariants": {},
        "settings": {},
    }


# =====================================================================
# T9: heavy demand
# =====================================================================

def t9_heavy_demand(out_dir=None):
    """T9: 500 orders from 50 customers, some cancelled, default payment mix.

    Proves: under real load all invariants I1 to I7 hold (R1, R5, R6) and the
    packing stations are the limit: never more than 3 orders PREPARING (R4),
    and packers did queue for a station.
    Metrics: throughput and p95 time spent in each stage.
    """
    # Slightly longer preparation than the other tests so that packers really
    # have to wait for a free station.
    settings = fast_settings(prep_step_time=(0.004, 0.01))
    service = _start_service(_stock_of_all_products(80), settings)

    # 5 of the 50 customers cancel all their orders: about 10% of the orders.
    customers = _make_customers(service, seed=9, customer_count=50, orders_each=10,
                                cancelling_customers=5)
    started = time.time()
    all_finished = _run_customers(customers, timeout=60)
    all_final = service.board.wait_all_final(30)
    seconds = time.time() - started

    shutdown_result = service.shutdown(out_dir=out_dir)

    summaries = _summaries(service)
    final_counts = _count_final_states(summaries)
    counters = service.board.counters()
    dispatched = final_counts.get(DISPATCHED, 0)

    checks = [
        ("all 50 customer threads finished", all_finished),
        ("all 500 orders were created", len(summaries) == 500),
        ("every order reached a final state before shutdown", all_final),
        ("at least one order was dispatched", dispatched > 0),
        ("highest PREPARING count is exactly 3 (never more)", counters["max_preparing"] == 3),
        ("at least one packer waited for a station", counters["ever_waited_for_station"] > 0),
    ]
    metrics = {
        "orders": len(summaries),
        "dispatched": dispatched,
        "cancelled": final_counts.get(CANCELLED, 0),
        "rejected": final_counts.get(REJECTED, 0),
        "payment_failed": final_counts.get(PAYMENT_FAILED, 0),
        "max_preparing": counters["max_preparing"],
        "ever_waited_for_station": counters["ever_waited_for_station"],
        "seconds": round(seconds, 3),
        "throughput_orders_per_second": round(len(summaries) / seconds, 1),
        "p95_received_to_reserved_s": _stage_p95(summaries, RECEIVED, RESERVED),
        "p95_reserved_to_paid_s": _stage_p95(summaries, RESERVED, PAID),
        "p95_paid_to_preparing_s": _stage_p95(summaries, PAID, PREPARING),
        "p95_preparing_to_dispatched_s": _stage_p95(summaries, PREPARING, DISPATCHED),
    }
    return _finish("T9", "Heavy demand (500 orders, 50 customers)", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T10: a slow order does not slow the others
# =====================================================================

def _run_normal_orders(with_slow_order, out_dir):
    """Helper for T10: 50 normal orders, optionally plus one very slow payment.

    Returns (service, settings, shutdown_result, p95 seconds receive->dispatch
    of the normal orders).
    """
    settings = fast_settings(payment_timeout=1.0)
    service = _start_service(_stock_of_all_products(1000), settings)

    if with_slow_order:
        # The bank would answer after 6 s, but the timeout cuts it at 1 s.
        service.submit("slow-customer", {"milk": 1}, ("ok", 6.0))

    customers = _make_customers(service, seed=10, customer_count=10, orders_each=5,
                                payment_plan=("ok", 0.01))
    _run_customers(customers, timeout=30)
    shutdown_result = _wait_then_shutdown(service, out_dir)

    durations = []
    for summary in _summaries(service):
        if summary["customer"] == "slow-customer":
            continue
        received_at = _time_reached(summary, RECEIVED)
        dispatched_at = _time_reached(summary, DISPATCHED)
        if dispatched_at is not None:
            durations.append(dispatched_at - received_at)
    return service, settings, shutdown_result, durations


def t10_slow_order_isolation(out_dir=None):
    """T10: one slow payment does not make other customers wait longer.

    Proves: stages are separated, so a stuck payment only holds one payment
    thread (R6). We run 50 normal orders twice, once alone (the baseline) and
    once together with one order whose bank answer takes 6 s. The p95 time
    from receive to dispatch of the normal orders must stay within
    1.5 x baseline + 0.05 s (the extra 0.05 s absorbs clock jitter on a
    busy machine).
    """
    _, _, baseline_shutdown, baseline_durations = _run_normal_orders(False, None)
    service, settings, shutdown_result, slow_run_durations = _run_normal_orders(True, out_dir)

    baseline_p95 = _p95(baseline_durations)
    slow_run_p95 = _p95(slow_run_durations)
    limit = 1.5 * baseline_p95 + 0.05

    baseline_rules_ok = True
    for rule in baseline_shutdown["invariants"].values():
        if not rule["ok"]:
            baseline_rules_ok = False

    p95_text = (f"p95 with the slow order ({slow_run_p95:.3f} s) <= 1.5 x baseline "
                f"({baseline_p95:.3f} s) + 0.05 s")
    checks = [
        ("baseline run dispatched all 50 normal orders", len(baseline_durations) == 50),
        ("slow run dispatched all 50 normal orders", len(slow_run_durations) == 50),
        ("baseline run: every invariant holds", baseline_rules_ok),
        (p95_text, slow_run_p95 <= limit),
    ]
    metrics = {
        "baseline_p95_receive_to_dispatch_s": round(baseline_p95, 4),
        "with_slow_p95_receive_to_dispatch_s": round(slow_run_p95, 4),
        "allowed_limit_s": round(limit, 4),
    }
    return _finish("T10", "Slow order isolation (6 s payment next to 50 normal orders)",
                   service, settings, shutdown_result, checks, metrics)


# =====================================================================
# T11: shutdown under load
# =====================================================================

def t11_shutdown_under_load(out_dir=None):
    """T11: closing the store while customers are still ordering.

    Proves (R7): after shutdown starts, new orders get SHUTDOWN_REJECTED, no
    accepted order is lost (the outcomes file lists each accepted order id
    exactly once), every order is final (I3) and every thread is joined.
    Customers place an order every 0.01 s, so many are still ordering when
    we call shutdown from this (the main) thread.
    """
    settings = fast_settings(prep_step_time=(0.004, 0.01))
    service = _start_service(_stock_of_all_products(80), settings)

    customers = _make_customers(service, seed=11, customer_count=50, orders_each=40,
                                cancelling_customers=5, gap=0.01)
    for customer in customers:
        customer.start()
    time.sleep(0.25)   # let the load build up, then close the store

    with contextlib.ExitStack() as stack:
        if out_dir is None:
            # We need the outcomes file for one of the checks, so write into a
            # temporary directory that is cleaned up after reading it.
            out_dir = stack.enter_context(tempfile.TemporaryDirectory(prefix="rushhour-t11-"))
        shutdown_result = service.shutdown(out_dir=out_dir)

        deadline = time.time() + 30
        for customer in customers:
            customer.join(timeout=max(0.0, deadline - time.time()))
        customers_finished = True
        for customer in customers:
            if customer.is_alive():
                customers_finished = False

        accepted_ids = []
        shutdown_rejected = 0
        for customer in customers:
            for order_id, message in customer.results:
                if order_id is not None:
                    accepted_ids.append(order_id)
                if message == "SHUTDOWN_REJECTED":
                    shutdown_rejected = shutdown_rejected + 1

        ids_in_file = []
        if shutdown_result["files"]:
            with open(shutdown_result["files"][0], encoding="utf-8") as file:
                outcomes = json.load(file)
            for order in outcomes["orders"]:
                ids_in_file.append(order["id"])

    summaries = _summaries(service)
    not_final = []
    for summary in summaries:
        if summary["state"] not in FINAL_STATES:
            not_final.append(summary["id"])

    checks = [
        ("all customer threads finished", customers_finished),
        ("some submits were answered SHUTDOWN_REJECTED", shutdown_rejected > 0),
        ("every accepted order is final", not_final == []),
        ("the outcomes file lists every accepted order id exactly once",
         sorted(ids_in_file) == sorted(accepted_ids) and len(set(ids_in_file)) == len(ids_in_file)),
    ]
    metrics = {
        "accepted_orders": len(accepted_ids),
        "shutdown_rejected_submits": shutdown_rejected,
        "final_states": _count_final_states(summaries),
    }
    return _finish("T11", "Shutdown under load", service, settings,
                   shutdown_result, checks, metrics)


# =====================================================================
# T12: the race WITHOUT locks (a demonstration, not a normal test)
# =====================================================================

def t12_unsafe_race(out_dir=None):
    """T12: the T1 setup on a build with the product locks switched OFF.

    THIS IS THE NO-LOCKS DEMONSTRATION. "passed" here means the race WAS seen:
    more than one order got the last unit, or stock went below zero. It shows
    why the locks are needed (analysis). Inventory(unsafe=True) also pauses
    between "check" and "update" so the race shows up reliably. The shared
    invariant results are reported but are EXPECTED to fail, so they are not
    counted in "passed".
    """
    settings = fast_settings()
    service = _start_service({"milk": 1}, settings, unsafe=True)

    start_together = threading.Barrier(50)
    customers = []
    for number in range(50):
        customers.append(CustomerThread(
            service, f"customer-{number:02d}", [{"milk": 1}],
            payment_plan=("ok", 0.01), start_barrier=start_together))
    _run_customers(customers, timeout=30)

    shutdown_result = _wait_then_shutdown(service, out_dir)

    ever_reserved = 0
    for summary in _summaries(service):
        if RESERVED in _history_states(summary):
            ever_reserved = ever_reserved + 1
    milk = _product(service, "milk")
    race_seen = ever_reserved > 1 or milk["lowest_available"] < 0
    lowest_text = (f"UNSAFE BUILD: lowest available stock = {milk['lowest_available']} "
                   "(safe build: never below 0)")

    checks = [
        (f"UNSAFE BUILD: orders that got the 1 unit = {ever_reserved} (safe build: 1)",
         ever_reserved > 1),
        (lowest_text, milk["lowest_available"] < 0),
        ("the race was observed (overselling happened)", race_seen),
    ]
    # Only the last check decides: either symptom is enough to show the race.
    broken_rules = []
    for rule_name in sorted(shutdown_result["invariants"]):
        if not shutdown_result["invariants"][rule_name]["ok"]:
            broken_rules.append(rule_name)

    return {
        "id": "T12",
        "title": "NO-LOCKS DEMONSTRATION: race on the last item (unsafe build)",
        "passed": race_seen,
        "checks": checks,
        "metrics": {
            "orders_that_got_the_unit": ever_reserved,
            "lowest_available": milk["lowest_available"],
            "invariants_broken_as_expected": broken_rules,
        },
        "events": service.board.events_since(0),
        "invariants": shutdown_result["invariants"],
        "settings": dataclasses.asdict(settings),
    }


# =====================================================================
# Command line: run scenarios and write the evidence logs
# =====================================================================

SCENARIOS = {
    "t1": t1_last_item_race,
    "t2": t2_all_or_nothing,
    "t3": t3_payment_failure,
    "t4": t4_payment_timeout,
    "t5": t5_cancel_during_payment,
    "t6": t6_cancel_during_preparation,
    "t7": t7_cancel_after_dispatch,
    "t8": t8_opposing_lock_order,
    "t9": t9_heavy_demand,
    "t10": t10_slow_order_isolation,
    "t11": t11_shutdown_under_load,
    "t12": t12_unsafe_race,
}

# "all" runs these. T12 is left out on purpose: it needs the unsafe build.
NORMAL_SCENARIOS = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10", "t11"]

MAX_EVENT_LINES = 300


def _gil_text():
    """Say whether the GIL is on (Python 3.13+ has sys._is_gil_enabled)."""
    check = getattr(sys, "_is_gil_enabled", None)
    if check is None:
        return "unknown (this Python has no sys._is_gil_enabled)"
    if check():
        return "enabled (normal build)"
    return "disabled (free-threaded build)"


def format_report(result):
    """The whole log for one scenario as text."""
    lines = []
    lines.append("=" * 72)
    lines.append(f"{result['id']}: {result['title']}")
    lines.append("=" * 72)
    lines.append("Python: " + sys.version.replace("\n", " "))
    lines.append("GIL: " + _gil_text())
    if result["settings"]:
        settings_parts = []
        for key, value in result["settings"].items():
            settings_parts.append(f"{key}={value}")
        lines.append("Settings: " + ", ".join(settings_parts))
    lines.append("")

    lines.append(f"Event log ({len(result['events'])} events)")
    lines.append("-" * 72)
    for number, event in enumerate(result["events"]):
        if number >= MAX_EVENT_LINES:
            hidden = len(result["events"]) - MAX_EVENT_LINES
            lines.append(f"... {hidden} more events not shown (log capped at {MAX_EVENT_LINES})")
            break
        lines.append(format_event(event))
    lines.append("")

    lines.append("Checks")
    lines.append("-" * 72)
    for description, ok in result["checks"]:
        lines.append(f"{'PASS' if ok else 'FAIL'}  {description}")
    lines.append("")

    lines.append("Metrics")
    lines.append("-" * 72)
    for name, value in result["metrics"].items():
        lines.append(f"{name} = {value}")
    lines.append("")

    lines.append("VERDICT: " + ("PASS" if result["passed"] else "FAIL"))
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Run rushhour test scenarios. Names: t1 ... t12, or 'all' (T1 to T11).")
    parser.add_argument("names", nargs="+", help="scenario names, e.g. t1 t5, or 'all'")
    parser.add_argument("--evidence-dir", default="docs/evidence",
                        help="where the <id>.log files are written")
    parser.add_argument("--out-dir", default="outputs",
                        help="where the outcomes JSON/CSV files are written")
    args = parser.parse_args(argv)

    names = []
    for name in args.names:
        name = name.lower()
        if name == "all":
            names.extend(NORMAL_SCENARIOS)
        elif name in SCENARIOS:
            names.append(name)
        else:
            parser.error("unknown scenario: " + name)

    os.makedirs(args.evidence_dir, exist_ok=True)
    any_failed = False
    for name in names:
        result = SCENARIOS[name](out_dir=os.path.join(args.out_dir, result_folder(name)))
        report = format_report(result)
        print(report)
        log_path = os.path.join(args.evidence_dir, result["id"] + ".log")
        with open(log_path, "w", encoding="utf-8") as file:
            file.write(report)
        if not result["passed"]:
            any_failed = True

    return 1 if any_failed else 0


def result_folder(name):
    """Each scenario writes its outcomes files into its own sub folder."""
    return name.upper()


if __name__ == "__main__":
    sys.exit(main())
