"""Tests for the WebSocket bridge (rushhour/serve.py).

The bridge runs in a background thread of the test process on a free port,
with fast settings. A real WebSocket client talks to it, exactly like the 3D
game will.
"""

import asyncio
import json
import threading

import pytest
from websockets.asyncio.client import connect

from rushhour.config import fast_settings
from rushhour.serve import BridgeServer

RACERS = 20


@pytest.fixture
def bridge(tmp_path):
    """Start the bridge on a free port (port 0 = the OS picks one). Stop it afterwards."""
    server = BridgeServer(settings=fast_settings(), out_dir=str(tmp_path), port=0)
    thread = threading.Thread(target=lambda: asyncio.run(server.run()), daemon=True)
    thread.start()
    assert server.ready.wait(timeout=5), "server did not start"
    yield server
    server.request_stop()
    thread.join(timeout=10)
    assert not thread.is_alive(), "server did not stop"


class TestClient:
    """A tiny helper around one WebSocket connection.

    The server sends snapshots all the time, so replies to our commands are
    mixed in with them. read_until() keeps reading and remembers every event.
    """

    __test__ = False  # tell pytest this is not a test class

    def __init__(self, websocket):
        self.websocket = websocket
        self.events = []        # every board event seen so far
        self.snapshots = 0

    async def read_until(self, wanted, timeout=10):
        """Read messages until wanted(message) is true. Returns that message."""
        async def loop():
            async for raw in self.websocket:
                message = json.loads(raw)
                if message["type"] == "events":
                    self.events.extend(message["events"])
                if message["type"] == "snapshot":
                    self.snapshots += 1
                if wanted(message):
                    return message
            raise AssertionError("connection closed")
        return await asyncio.wait_for(loop(), timeout)

    async def command(self, text):
        """Send raw text and return the ack or error reply."""
        await self.websocket.send(text)
        return await self.read_until(lambda m: m["type"] in ("ack", "error"))

    async def ask(self, **message):
        return await self.command(json.dumps(message))


def count_events(client, kind):
    return sum(1 for event in client.events if event["kind"] == kind)


async def play(port):
    async with connect(f"ws://127.0.0.1:{port}") as websocket:
        client = TestClient(websocket)

        # 1. hello comes first, then snapshots keep arriving.
        hello = json.loads(await websocket.recv())
        assert hello["type"] == "hello"
        names = [product["name"] for product in hello["products"]]
        assert "golden_mango" in names
        snapshot = await client.read_until(lambda m: m["type"] == "snapshot")
        assert "inventory" in snapshot["data"]
        assert "gil_enabled" in snapshot

        # 2. Payments always succeed, so a unit that is reserved stays sold.
        reply = await client.ask(type="force_payment", mode="ok")
        assert reply["type"] == "ack"
        reply = await client.ask(type="restock", product="milk", qty=5)
        assert reply["type"] == "ack"

        # 3. The race: golden_mango has exactly 1 unit, 20 customers want it.
        reply = await client.ask(type="race", product="golden_mango", n=RACERS)
        assert reply["type"] == "ack"
        await client.read_until(
            lambda m: count_events(client, "reserved") + count_events(client, "rejected")
            >= RACERS, timeout=10)
        assert count_events(client, "reserved") == 1
        assert count_events(client, "rejected") == RACERS - 1

        # 4. Bad input gets an error reply, and the server keeps working.
        bad_messages = [
            "this is not json",
            json.dumps([1, 2, 3]),
            json.dumps({"type": "launch_missiles"}),
            json.dumps({"type": "race", "product": "milk", "n": 100000}),
            json.dumps({"type": "race", "product": "plutonium", "n": 3}),
            json.dumps({"type": "cancel", "order_id": "one"}),
            json.dumps({"type": "submit", "lines": {"milk": -4}}),
            json.dumps({"type": "force_payment", "mode": "chaos"}),
        ]
        for text in bad_messages:
            reply = await client.command(text)
            assert reply["type"] == "error", text
        reply = await client.ask(type="submit", lines={"milk": 1})
        assert reply["type"] == "ack"
        assert reply["result"]["status"] == "ACCEPTED"

        # 5. Shutdown: ack now, then a 'closed' message with the report.
        reply = await client.ask(type="shutdown")
        assert reply["type"] == "ack"
        closed = await client.read_until(lambda m: m["type"] == "closed")
        invariants = closed["report"]["invariants"]
        assert invariants, "no invariants in the report"
        for name, result in invariants.items():
            assert result["ok"], f"{name} failed: {result['detail']}"
        assert closed["report"]["still_running"] == []
        return closed


def test_bridge_end_to_end(bridge, tmp_path):
    closed = asyncio.run(play(bridge.port))
    assert len(closed["report"]["files"]) == 2
    assert len(list(tmp_path.glob("outcomes-*.json"))) == 1
