"""A fake payment gateway.

Real payments are out of scope for the assignment, so we SIMULATE them:
each payment succeeds, fails, or is slow. A slow payment that takes longer than
settings.payment_timeout counts as a failure ("timed out"), so no thread ever
waits on a payment forever (requirement R6).
"""

import random
import time


def choose_payment(order, settings):
    """Decide how this order's payment will go. Returns (result, seconds).

    result is "ok" or "fail"; seconds is how long the gateway takes to answer.
    """
    # Tests can force a result for one order, e.g. ("fail", 0.1).
    if order.payment_plan is not None:
        return order.payment_plan

    # Each order gets its own random generator, seeded from its id, so the
    # same order id always gets the same payment result. That makes runs
    # repeatable for test evidence.
    rng = random.Random(settings.seed * 1000003 + order.id)
    roll = rng.random()
    low, high = settings.payment_normal_time

    if roll < settings.payment_ok_chance:
        return ("ok", rng.uniform(low, high))
    if roll < settings.payment_ok_chance + settings.payment_fail_chance:
        return ("fail", rng.uniform(low, high))

    # A slow payment. It will succeed only if it answers before the timeout.
    slow_low, slow_high = settings.payment_slow_time
    return ("ok", rng.uniform(slow_low, slow_high))


def run_payment(order, settings):
    """Pretend to talk to the bank. Returns "ok", "fail" or "timeout".

    The calling thread sleeps while it "waits for the bank". Sleeping does not
    use the CPU, and the other threads keep working meanwhile.
    """
    result, seconds = choose_payment(order, settings)

    if seconds > settings.payment_timeout:
        # The bank is too slow. We stop waiting at the timeout and give up.
        time.sleep(settings.payment_timeout)
        return "timeout"

    time.sleep(seconds)
    return result
