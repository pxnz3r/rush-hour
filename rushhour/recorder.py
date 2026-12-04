"""Saving final order outcomes to files (requirement R7), and formatting events."""

import csv
import json
import os
import time


def write_outcomes(service, out_dir):
    """Write every order's final outcome to a JSON file and a CSV file.

    Returns the two file paths.
    """
    os.makedirs(out_dir, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    json_path = os.path.join(out_dir, f"outcomes-{stamp}.json")
    csv_path = os.path.join(out_dir, f"outcomes-{stamp}.csv")

    summaries = [order.summary() for order in service.all_orders()]
    summaries.sort(key=lambda s: s["id"])

    with open(json_path, "w", encoding="utf-8") as file:
        json.dump({
            "written_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "orders": summaries,
            "inventory": service.inventory.snapshot(),
            "invariants": service.check_invariants(final=True),
        }, file, indent=2)

    with open(csv_path, "w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["order_id", "customer", "lines", "final_state", "reason",
                         "states_visited", "seconds_open"])
        for s in summaries:
            states = " > ".join(step["state"] for step in s["history"])
            lines = "; ".join(f"{name} x{qty}" for name, qty in s["lines"].items())
            seconds = s["history"][-1]["time"] - s["history"][0]["time"]
            writer.writerow([s["id"], s["customer"], lines, s["state"], s["reason"],
                             states, f"{seconds:.3f}"])

    return [json_path, csv_path]


def format_event(event):
    """One event as a readable log line, e.g.
    [   1.234s] payer-3      #17   paid             RESERVED -> PAID
    """
    order = f"#{event['order']}" if event["order"] is not None else "-"
    return (f"[{event['t']:8.3f}s] {event['thread']:<12} {order:<6} "
            f"{event['kind']:<20} {event['detail']}")
