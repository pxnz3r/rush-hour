"""The WebSocket bridge: lets the 3D game watch and control the OrderService.

Run it with:   python -m rushhour.serve [--host 127.0.0.1] [--port 8765] [--fast]

Two worlds meet in this file, so keep this picture in mind:

    THREAD WORLD (the core)                 ASYNCIO WORLD (this file)
    reservation / payment / packing         one event loop, main thread
    threads, customer threads               sends snapshots, reads commands

 * The core's threads run by themselves. They never wait for the network.
 * The event loop only calls the core's quick public methods (snapshot(),
   submit(), cancel() ...). Each of those takes a lock for a moment and gives
   it back BEFORE we ever `await` anything. We never `await` while holding a
   core lock, so a slow browser can not freeze a worker thread.
 * Anything slow (service.shutdown() can take seconds) runs in its own thread,
   so the loop keeps streaming snapshots. When that thread finishes it hands
   the result back with loop.call_soon_threadsafe(), the one safe way for a
   normal thread to touch the event loop.

All the server's own settings (payment mode, which service is current, ...)
are only touched by code running on the event loop, so they need no lock.
The protocol is described in docs/protocol.md.
"""

import argparse
import asyncio
import json
import random
import sys
import threading

from websockets.asyncio.server import broadcast, serve

from rushhour.config import Settings, fast_settings
from rushhour.customers import CustomerThread, random_lines
from rushhour.service import OrderService

SNAPSHOT_INTERVAL = 0.05      # seconds between snapshots: 20 per second
MAX_MESSAGE_BYTES = 64 * 1024 # biggest message we accept from a client
MAX_CROWD = 500               # biggest n for rush / race
MAX_RESTOCK = 100
MAX_LINES_PER_ORDER = 8
MAX_QUANTITY_PER_LINE = 20
PAYMENT_MODES = ("random", "ok", "fail", "slow")


class CommandError(Exception):
    """A command was wrong. The message is sent back to the client as an error."""


# ---------------------------------------------------------------------------
# Small checking helpers. Client input is untrusted, so every value is checked.
# ---------------------------------------------------------------------------

def read_int(message, key, low, high):
    """Get message[key] as an int between low and high, or raise CommandError."""
    value = message.get(key)
    # bool is a subclass of int in Python, so True would pass isinstance(int).
    if isinstance(value, bool) or not isinstance(value, int):
        raise CommandError(f"'{key}' must be an integer")
    if value < low or value > high:
        raise CommandError(f"'{key}' must be between {low} and {high}")
    return value


def read_product(service, message, key="product"):
    """Get a product name from the message and check the store sells it."""
    name = message.get(key)
    if not isinstance(name, str) or not service.inventory.knows(name):
        raise CommandError("unknown product")
    return name


def read_payment_mode(message, key, allow_missing):
    """Get a payment mode string ('random', 'ok', 'fail', 'slow')."""
    mode = message.get(key)
    if mode is None and allow_missing:
        return None
    if mode not in PAYMENT_MODES:
        raise CommandError(f"'{key}' must be one of " + ", ".join(PAYMENT_MODES))
    return mode


def read_lines(service, message):
    """Get an order's lines {"milk": 2, ...} and check every name and quantity."""
    lines = message.get("lines")
    if not isinstance(lines, dict) or not lines:
        raise CommandError("'lines' must be a non-empty object like {\"milk\": 1}")
    if len(lines) > MAX_LINES_PER_ORDER:
        raise CommandError("too many lines in one order")
    clean = {}
    for name, quantity in lines.items():
        if not service.inventory.knows(name):
            raise CommandError("unknown product")
        if isinstance(quantity, bool) or not isinstance(quantity, int):
            raise CommandError("quantities must be integers")
        if quantity < 1 or quantity > MAX_QUANTITY_PER_LINE:
            raise CommandError(f"quantity must be between 1 and {MAX_QUANTITY_PER_LINE}")
        clean[name] = quantity
    return clean


# ---------------------------------------------------------------------------
# The bridge
# ---------------------------------------------------------------------------

class BridgeServer:
    """Owns one OrderService and any number of WebSocket clients."""

    def __init__(self, settings=None, out_dir="outputs", host="127.0.0.1", port=8765):
        self.settings = settings if settings is not None else Settings()
        self.out_dir = out_dir
        self.host = host
        self.port = port                    # replaced by the real port once listening

        self.service = self._new_service()
        self.clients = set()                # open WebSocket connections
        self.payment_mode = "random"        # set by the force_payment command
        self.stage = "running"              # "running", "closing" or "closed"
        self.last_event_seq = 0             # newest board event already broadcast
        self.snapshot_number = 0
        self.crowd_number = 0               # makes customer thread names unique
        self.rng = random.Random()
        self.shutdown_thread = None

        self.loop = None                    # the event loop, set in run()
        self.stop_event = None              # asyncio.Event, set in run()
        self.ready = threading.Event()      # set once the server is listening

    def _new_service(self):
        return OrderService(settings=self.settings).start()

    # ----------------------------------------------------------- running

    async def run(self):
        """Serve until request_stop() is called (or Ctrl+C cancels this task)."""
        self.loop = asyncio.get_running_loop()
        self.stop_event = asyncio.Event()
        # compression=None: our messages are small and frequent, so the
        # extra CPU and delay of compressing them is not worth it.
        async with serve(self.handle_client, self.host, self.port,
                         max_size=MAX_MESSAGE_BYTES, compression=None) as server:
            self.port = server.sockets[0].getsockname()[1]
            print(f"rushhour bridge listening on ws://{self.host}:{self.port}", flush=True)
            self.ready.set()
            streamer = asyncio.create_task(self.stream_forever())
            try:
                await self.stop_event.wait()
            finally:
                streamer.cancel()
                self.close_service_for_exit()

    def request_stop(self):
        """Ask run() to finish. Safe to call from any thread (used by tests)."""
        self.loop.call_soon_threadsafe(self.stop_event.set)

    def close_service_for_exit(self):
        """Make sure outcomes are written before the process ends (Ctrl+C or stop).

        This blocks the loop, which is fine: we are leaving anyway.
        """
        if self.stage == "closing":
            if self.shutdown_thread is not None:
                self.shutdown_thread.join(timeout=self.settings.shutdown_grace + 5.0)
            return
        if self.stage == "closed":
            return
        print("shutting down the store, writing outcomes ...", flush=True)
        report = self.service.shutdown(out_dir=self.out_dir)
        self.stage = "closed"
        print(f"outcomes written: {report['files']}", flush=True)

    # ----------------------------------------------------------- streaming

    async def stream_forever(self):
        """Every 50 ms send the snapshot, and any new events, to all clients."""
        while True:
            if self.clients:
                self.broadcast_snapshot()
                self.broadcast_new_events()
            await asyncio.sleep(SNAPSHOT_INTERVAL)

    def broadcast_snapshot(self):
        self.snapshot_number += 1
        # service.snapshot() takes core locks only inside itself and returns a
        # plain copy, so no lock is held once we get here.
        is_gil_enabled = getattr(sys, "_is_gil_enabled", lambda: True)
        send_to_all(self.clients, {
            "type": "snapshot",
            "seq": self.snapshot_number,
            "data": self.service.snapshot(),
            "gil_enabled": is_gil_enabled(),
        })

    def broadcast_new_events(self):
        events = self.service.board.events_since(self.last_event_seq)
        if not events:
            return
        self.last_event_seq = events[-1]["seq"]
        send_to_all(self.clients, {"type": "events", "events": events})

    def make_hello(self):
        """The first message every client gets."""
        products = [{"name": p["name"], "initial": p["initial"]}
                    for p in self.service.inventory.snapshot()]
        settings = self.settings
        return {
            "type": "hello",
            "products": products,
            "settings": {
                "reservation_workers": settings.reservation_workers,
                "payment_workers": settings.payment_workers,
                "packing_workers": settings.packing_workers,
                "packing_stations": settings.packing_stations,
                "payment_timeout": settings.payment_timeout,
                "prep_steps": settings.prep_steps,
                "snapshot_hz": round(1 / SNAPSHOT_INTERVAL),
            },
        }

    # ----------------------------------------------------------- clients

    async def handle_client(self, websocket):
        """One coroutine per connected client: greet it, then answer its commands."""
        self.clients.add(websocket)
        try:
            await websocket.send(json.dumps(self.make_hello()))
            async for raw_message in websocket:
                reply = self.handle_message(raw_message)
                await websocket.send(json.dumps(reply))
        finally:
            self.clients.discard(websocket)

    def handle_message(self, raw_message):
        """Turn one raw client message into a reply dict. Never raises."""
        command = "?"
        try:
            if not isinstance(raw_message, str):
                raise CommandError("send text (JSON), not binary")
            try:
                message = json.loads(raw_message)
            except ValueError:
                raise CommandError("not valid JSON") from None
            if not isinstance(message, dict) or not isinstance(message.get("type"), str):
                raise CommandError("message must be an object with a string 'type'")
            command = message["type"]
            handler = self.command_table().get(command)
            if handler is None:
                raise CommandError(f"unknown command '{command[:40]}'")
            result = handler(message)
            return {"type": "ack", "command": command, "result": result}
        except CommandError as problem:
            return {"type": "error", "command": command, "message": str(problem)}
        except Exception as problem:  # noqa: BLE001  (a bug in one handler must not kill the server)
            print(f"command {command!r} crashed: {problem!r}", file=sys.stderr, flush=True)
            return {"type": "error", "command": command, "message": "internal error"}

    def command_table(self):
        return {
            "submit": self.command_submit,
            "cancel": self.command_cancel,
            "rush": self.command_rush,
            "race": self.command_race,
            "restock": self.command_restock,
            "force_payment": self.command_force_payment,
            "shutdown": self.command_shutdown,
            "restart": self.command_restart,
        }

    # ----------------------------------------------------------- commands

    def require_open_store(self):
        if not self.service.accepting:
            raise CommandError("the store is closed (send 'restart' after shutdown)")

    def payment_plan_for(self, mode):
        """Turn a mode name into the (result, seconds) plan the core understands."""
        normal_seconds = self.settings.payment_normal_time[0]
        if mode == "ok":
            return ("ok", normal_seconds)
        if mode == "fail":
            return ("fail", normal_seconds)
        if mode == "slow":
            # Longer than the timeout, so the payment times out.
            return ("ok", 2 * self.settings.payment_timeout)
        return None  # "random": let the core pick

    def command_submit(self, message):
        self.require_open_store()
        lines = read_lines(self.service, message)
        mode = read_payment_mode(message, "payment", allow_missing=True) or self.payment_mode
        order_id, status = self.service.submit("player", lines, self.payment_plan_for(mode))
        return {"order_id": order_id, "status": status}

    def command_cancel(self, message):
        order_id = read_int(message, "order_id", 1, 2**31)
        return {"order_id": order_id, "status": self.service.cancel(order_id)}

    def command_rush(self, message):
        """n customers, each placing 2 to 4 random orders with small gaps."""
        self.require_open_store()
        count = read_int(message, "n", 1, MAX_CROWD)
        plan = self.payment_plan_for(self.payment_mode)
        names = [p["name"] for p in self.service.inventory.snapshot()]
        for _ in range(count):
            self.crowd_number += 1
            orders = [random_lines(self.rng, names) for _ in range(self.rng.randint(2, 4))]
            customer = CustomerThread(self.service, f"rush-{self.crowd_number}", orders,
                                      gap=self.rng.uniform(0.02, 0.15), payment_plan=plan)
            customer.start()
        return {"customers": count}

    def command_race(self, message):
        """n customers all try to buy 1 unit of one product at the same instant."""
        self.require_open_store()
        product = read_product(self.service, message)
        count = read_int(message, "n", 1, MAX_CROWD)
        plan = self.payment_plan_for(self.payment_mode)
        # The barrier holds every racer until all n threads exist, then lets
        # them go together, so they really compete for the same lock.
        start_line = threading.Barrier(count)
        for _ in range(count):
            self.crowd_number += 1
            customer = CustomerThread(self.service, f"racer-{self.crowd_number}",
                                      [{product: 1}], payment_plan=plan,
                                      start_barrier=start_line)
            customer.start()
        return {"product": product, "customers": count}

    def command_restock(self, message):
        self.require_open_store()
        product = read_product(self.service, message)
        quantity = read_int(message, "qty", 1, MAX_RESTOCK)
        self.service.restock(product, quantity)
        return {"product": product, "qty": quantity}

    def command_force_payment(self, message):
        self.payment_mode = read_payment_mode(message, "mode", allow_missing=False)
        return {"mode": self.payment_mode}

    def command_shutdown(self, message):
        if self.stage != "running":
            raise CommandError(f"the store is already {self.stage}")
        self.stage = "closing"
        # shutdown() can take seconds, so it runs in a normal thread and the
        # event loop keeps sending snapshots meanwhile.
        self.shutdown_thread = threading.Thread(
            target=self.shutdown_in_thread, name="bridge-shutdown", daemon=True)
        self.shutdown_thread.start()
        return {"stage": "closing"}

    def shutdown_in_thread(self):
        """Runs in a worker thread. Hands its result back to the event loop."""
        try:
            report = self.service.shutdown(out_dir=self.out_dir)
        except Exception as problem:  # noqa: BLE001  (the client must still get 'closed')
            report = {"error": repr(problem)}
        # We are NOT on the event loop thread, so we must not touch self.clients
        # or call broadcast() directly. call_soon_threadsafe queues the call
        # to run later on the loop thread.
        self.loop.call_soon_threadsafe(self.finish_shutdown, report)

    def finish_shutdown(self, report):
        """Runs on the event loop thread, after the shutdown thread is done."""
        self.stage = "closed"
        send_to_all(self.clients, {"type": "closed", "report": report})

    def command_restart(self, message):
        if self.stage != "closed":
            raise CommandError("restart is only possible after shutdown has finished")
        self.service = self._new_service()
        self.stage = "running"
        self.last_event_seq = 0     # the new board starts numbering events at 1
        send_to_all(self.clients, self.make_hello())
        return {"stage": "running"}


def send_to_all(clients, message):
    """Send one JSON message to every connected client without waiting."""
    if clients:
        broadcast(clients, json.dumps(message))


# ---------------------------------------------------------------------------
# Command line
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="Rush Hour WebSocket bridge")
    parser.add_argument("--host", default="127.0.0.1",
                        help="address to listen on (default: this computer only)")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--fast", action="store_true", help="short delays, for demos and tests")
    args = parser.parse_args()

    settings = fast_settings() if args.fast else Settings()
    bridge = BridgeServer(settings=settings, host=args.host, port=args.port)
    try:
        asyncio.run(bridge.run())
    except KeyboardInterrupt:
        # asyncio.run already ran run()'s cleanup, which wrote the outcomes.
        pass


if __name__ == "__main__":
    main()
