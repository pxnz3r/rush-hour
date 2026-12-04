"""All the numbers we chose, in one place.

Each value has a comment saying WHY we picked it, because the assignment asks us
to justify our choices using Operating Systems ideas.
"""

from dataclasses import dataclass

# Starting stock for the supermarket. Some products have only 1 to 3 units on
# purpose, so customers really do fight over the last unit.
DEFAULT_STOCK = {
    "milk": 12,
    "bread": 10,
    "eggs": 8,
    "rice": 6,
    "coffee": 3,
    "chocolate": 3,
    "avocado": 2,
    "golden_mango": 1,
}


@dataclass
class Settings:
    """Settings for one run of the system.

    The defaults are "real" speeds that look good in the game.
    Tests use fast_settings() below so they finish in seconds.
    """

    # --- How many threads work at each stage ---
    # Reserving stock is very quick (just a few lock operations), so 4 threads
    # are enough to create real competition for the product locks.
    reservation_workers: int = 4
    # Payment threads spend nearly all their time WAITING for the gateway, not
    # using the CPU, so we can have more of them than the computer has cores.
    payment_workers: int = 8
    # 6 packers but only 3 packing stations (see packing_stations). Having more
    # packers than stations proves the SEMAPHORE enforces the limit, not the
    # number of threads.
    packing_workers: int = 6

    # --- The limited resource (requirement R4) ---
    # 3 packing benches = 3 staff members who can prepare an order at once.
    packing_stations: int = 3

    # --- Payment simulation ---
    # A payment that takes longer than this is treated as failed. This puts an
    # upper bound on how long one slow payment can block one payment thread.
    payment_timeout: float = 3.0
    payment_ok_chance: float = 0.75     # 75% of payments succeed normally
    payment_fail_chance: float = 0.15   # 15% are declined
    #                                     the other 10% are slow (delayed)
    payment_normal_time: tuple = (0.3, 1.0)   # seconds, for normal payments
    payment_slow_time: tuple = (2.0, 6.0)     # seconds, some go past the timeout

    # --- Packing (preparation) ---
    # Preparation happens in small steps so a cancel can stop it in the middle.
    prep_steps: int = 5
    prep_step_time: tuple = (0.1, 0.3)  # seconds per step -> 0.5 to 1.5 s total

    # --- Waiting and shutdown ---
    # How often a waiting thread wakes up to check "should I stop?".
    poll_interval: float = 0.2
    # How long shutdown lets paid orders finish before cancelling them.
    shutdown_grace: float = 10.0
    # If NOTHING in the whole system changes for this long while orders are
    # still open, the watchdog reports a stall (which would mean a deadlock).
    stall_after: float = 8.0
    # Maximum number of orders waiting in the intake queue (backpressure).
    intake_queue_size: int = 1000

    # Random seed so runs can be repeated for test evidence.
    seed: int = 42


def fast_settings(**changes):
    """Settings with every delay made much shorter, for tests and demos.

    The rules and limits stay exactly the same; only the clock is faster.
    Pass keyword arguments to change any setting, e.g. fast_settings(seed=7).
    """
    settings = Settings(
        payment_timeout=0.3,
        payment_normal_time=(0.005, 0.02),
        payment_slow_time=(0.2, 0.6),
        prep_step_time=(0.002, 0.006),
        poll_interval=0.02,
        shutdown_grace=3.0,
        stall_after=2.0,
    )
    for name, value in changes.items():
        setattr(settings, name, value)
    return settings
