"""Small unit tests for the rules of OrderService (no timing involved)."""

import pytest

from rushhour.config import fast_settings
from rushhour.order import CANCELLED, PAID, RECEIVED, RESERVED, Order
from rushhour.service import OrderService


@pytest.fixture
def service():
    """A running service with a little stock; always shut down afterwards."""
    running_service = OrderService({"milk": 5, "eggs": 5}, fast_settings()).start()
    yield running_service
    if running_service.running:
        running_service.shutdown()


def test_illegal_state_move_raises(service):
    # RECEIVED -> PAID is not in ALLOWED_MOVES, so _set_state must refuse.
    order = Order(1, "tester", {"milk": 1})
    with order.lock, pytest.raises(RuntimeError):
        service._set_state(order, PAID)
    assert order.state == RECEIVED


def test_change_state_returns_false_when_state_not_allowed(service):
    order = Order(1, "tester", {"milk": 1})
    moved = service._change_state(order, {RESERVED}, PAID)   # the order is RECEIVED
    assert moved is False
    assert order.state == RECEIVED


def test_change_state_returns_true_when_state_allowed(service):
    order = Order(1, "tester", {"milk": 1})
    moved = service._change_state(order, {RECEIVED}, CANCELLED, "test")
    assert moved is True
    assert order.state == CANCELLED


def test_submit_unknown_product_is_invalid(service):
    assert service.submit("tester", {"unicorn": 1}) == (None, "INVALID")


def test_submit_zero_quantity_is_invalid(service):
    assert service.submit("tester", {"milk": 0}) == (None, "INVALID")


def test_submit_bool_quantity_is_invalid(service):
    assert service.submit("tester", {"milk": True}) == (None, "INVALID")
    assert service.submit("tester", {"milk": False}) == (None, "INVALID")


def test_submit_empty_order_is_invalid(service):
    assert service.submit("tester", {}) == (None, "INVALID")


def test_submit_after_shutdown_is_rejected(service):
    service.shutdown()
    assert service.submit("tester", {"milk": 1}) == (None, "SHUTDOWN_REJECTED")
