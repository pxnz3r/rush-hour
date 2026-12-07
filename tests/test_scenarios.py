"""One pytest test per scenario in docs/test-plan.md (T1 to T11, and T12 on request).

Each test runs the scenario from rushhour/scenarios.py and asserts it passed.
If it fails, the message lists every failed check.
"""

import os

import pytest

from rushhour import scenarios


def assert_scenario_passed(result):
    """Fail with a readable list of the checks that did not hold."""
    failed = []
    for description, ok in result["checks"]:
        if not ok:
            failed.append(description)
    failed_text = "\n  ".join(failed)
    message = f"{result['id']} failed these checks:\n  {failed_text}\nmetrics: {result['metrics']}"
    assert result["passed"], message


def test_t1_last_item_race(tmp_path):
    assert_scenario_passed(scenarios.t1_last_item_race(out_dir=str(tmp_path)))


def test_t2_all_or_nothing(tmp_path):
    assert_scenario_passed(scenarios.t2_all_or_nothing(out_dir=str(tmp_path)))


def test_t3_payment_failure(tmp_path):
    assert_scenario_passed(scenarios.t3_payment_failure(out_dir=str(tmp_path)))


def test_t4_payment_timeout(tmp_path):
    assert_scenario_passed(scenarios.t4_payment_timeout(out_dir=str(tmp_path)))


def test_t5_cancel_during_payment(tmp_path):
    assert_scenario_passed(scenarios.t5_cancel_during_payment(out_dir=str(tmp_path)))


def test_t6_cancel_during_preparation(tmp_path):
    assert_scenario_passed(scenarios.t6_cancel_during_preparation(out_dir=str(tmp_path)))


def test_t7_cancel_after_dispatch(tmp_path):
    assert_scenario_passed(scenarios.t7_cancel_after_dispatch(out_dir=str(tmp_path)))


def test_t8_opposing_lock_order(tmp_path):
    assert_scenario_passed(scenarios.t8_opposing_lock_order(out_dir=str(tmp_path)))


def test_t9_heavy_demand(tmp_path):
    assert_scenario_passed(scenarios.t9_heavy_demand(out_dir=str(tmp_path)))


def test_t10_slow_order_isolation(tmp_path):
    assert_scenario_passed(scenarios.t10_slow_order_isolation(out_dir=str(tmp_path)))


def test_t11_shutdown_under_load(tmp_path):
    assert_scenario_passed(scenarios.t11_shutdown_under_load(out_dir=str(tmp_path)))


@pytest.mark.skipif(os.environ.get("RUSHHOUR_UNSAFE") != "1",
                    reason="T12 runs the build WITHOUT locks; set RUSHHOUR_UNSAFE=1 to run it")
def test_t12_unsafe_race(tmp_path):
    assert_scenario_passed(scenarios.t12_unsafe_race(out_dir=str(tmp_path)))
