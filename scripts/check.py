"""Cross-platform repository check runner (lint, test, web lint, web build).

Run from repo root:
    uv run python scripts/check.py
"""

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def run_step(label: str, cmd: list[str], cwd: Path = ROOT) -> int:
    print(f"==> {label}: {' '.join(cmd)}", flush=True)
    result = subprocess.run(cmd, cwd=cwd, check=False)
    if result.returncode != 0:
        print(f"FAIL: {label} (exit {result.returncode})", file=sys.stderr, flush=True)
    return result.returncode


def main() -> int:
    npm = shutil.which("npm") or "npm"
    steps = [
        ("python lint", ["uv", "run", "ruff", "check", "."], ROOT),
        ("python tests", ["uv", "run", "pytest", "-q"], ROOT),
        ("web lint", [npm, "run", "lint"], ROOT / "web"),
        ("web build", [npm, "run", "build"], ROOT / "web"),
    ]
    for label, cmd, cwd in steps:
        rc = run_step(label, cmd, cwd)
        if rc != 0:
            return rc
    print("ALL CHECKS PASSED", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
