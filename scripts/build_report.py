"""Build the report PDF from docs/report/report.html.

What it does, step by step:
  1. Reads the HTML template.
  2. Fills in the member names (from docs/report/members.json if it exists,
     otherwise blank lines for handwriting).
  3. Copies the check lines, metrics and verdict from the evidence logs into the
     template, and fills {{T9.some_metric}} style placeholders.
  4. Writes the finished HTML to docs/report/build/report.html.
  5. Asks headless Chrome to print that page to docs/report/report.pdf (A4).

Run it with:   uv run python scripts/build_report.py
Options:       --chrome PATH   use a different Chrome / Edge executable
Only the standard library is used.
"""

import argparse
import html
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPORT_DIR = ROOT / "docs" / "report"
TEMPLATE = REPORT_DIR / "report.html"
MEMBERS = REPORT_DIR / "members.json"
BUILD_DIR = REPORT_DIR / "build"
EVIDENCE_DIR = ROOT / "docs" / "evidence"
PDF_PATH = REPORT_DIR / "report.pdf"
DEFAULT_CHROME = (
    shutil.which("chrome")
    or shutil.which("google-chrome")
    or shutil.which("chromium")
    or r"C:/Program Files/Google/Chrome/Application/chrome.exe"
)

DEFAULT_CLASS_NAME = "BS(CS)"
BLANK = '<span class="blank"></span>'


def esc(text):
    """Make text safe to put inside HTML."""
    return html.escape(str(text), quote=False)


# ---------------------------------------------------------------- members
def load_members():
    """Return (members, instructor, class_name). All come from members.json if present."""
    if MEMBERS.exists():
        data = json.loads(MEMBERS.read_text(encoding="utf-8"))
        return (
            data.get("members", []),
            data.get("instructor", ""),
            data.get("class_name", DEFAULT_CLASS_NAME),
        )
    return None, "", DEFAULT_CLASS_NAME


def members_table(members):
    """The table on the cover. Blank rows when no members file exists."""
    rows = []
    if members:
        for m in members:
            rows.append(
                "<tr>" + "".join(
                    f"<td>{esc(m.get(key, ''))}</td>"
                    for key in ("name", "roll", "section", "department")
                ) + "</tr>"
            )
    else:
        rows = ["<tr><td></td><td></td><td></td><td></td></tr>"] * 3
    return (
        '<table class="members"><tr><th>Name</th><th>Roll number</th>'
        "<th>Section</th><th>Department</th></tr>" + "".join(rows) + "</table>"
    )


def running_header(members, class_name):
    """Text printed at the top of every page (the brief asks for name, class,
    section, department and roll number on every sheet). It is returned as a
    CSS string, because it goes into an @page margin box: "line 1\\A line 2"."""
    lines = [f"CSC-320 Operating Systems, Assignment 3 | Class {class_name}"]
    if members:
        for m in members:
            lines.append(
                f"{m.get('name', '')} | Roll no. {m.get('roll', '')} | "
                f"Section {m.get('section', '')} | {m.get('department', '')}"
            )
    else:
        for _ in range(3):
            lines.append("Name ____________________ | Roll no. __________ | "
                         "Section ______ | Department ______________")
    safe = [line.replace("\\", "").replace('"', "'") for line in lines]
    return '"' + "\\A ".join(safe) + '"'


# --------------------------------------------------------------- evidence
def read_log(test_id):
    """Return the lines of docs/evidence/<ID>.log, or None if it is missing."""
    path = EVIDENCE_DIR / f"{test_id}.log"
    if not path.exists():
        return None
    return path.read_text(encoding="utf-8", errors="replace").splitlines()


def evidence_block(test_id):
    """The part of a log from the 'Checks' heading to the end (checks,
    metrics, VERDICT), as a monospace box."""
    lines = read_log(test_id)
    if lines is None:
        return f'<pre class="evidence">[{test_id}: log not found, run the scenarios first]</pre>'
    start = next((i for i, line in enumerate(lines) if line.strip() == "Checks"), 0)
    kept = [ln for ln in lines[start:] if not set(ln.strip()) <= {"-"} or not ln.strip()]
    text = "\n".join(kept).strip()
    return f'<pre class="evidence">{esc(text)}</pre>'


def log_values(test_id):
    """Read 'key = value' metric lines, the VERDICT and the GIL line of a log."""
    values = {}
    lines = read_log(test_id)
    if lines is None:
        return values
    for line in lines:
        if line.startswith("VERDICT:"):
            values["verdict"] = line.split(":", 1)[1].strip()
        elif line.startswith("GIL:"):
            values["gil"] = line.split(":", 1)[1].strip()
        elif re.match(r"^\w+ = ", line):
            key, value = line.split(" = ", 1)
            values[key] = value.strip()
    return values


# ------------------------------------------------------------------ build
def build_html():
    text = TEMPLATE.read_text(encoding="utf-8")
    members, instructor, class_name = load_members()

    text = text.replace("{{class_name}}", esc(class_name))
    text = text.replace("{{members_table}}", members_table(members))
    text = text.replace("{{runhead_css}}", running_header(members, class_name))
    text = text.replace("{{instructor}}", esc(instructor) if instructor else BLANK)

    # <!-- EVIDENCE:T1 --> becomes the evidence box.
    text = re.sub(r"<!-- EVIDENCE:(T\d+) -->", lambda m: evidence_block(m.group(1)), text)

    # {{T9.p95_reserved_to_paid_s}} becomes the value from the log.
    cache = {}
    missing = []

    def fill(match):
        test_id, key = match.group(1), match.group(2)
        if test_id not in cache:
            cache[test_id] = log_values(test_id)
        value = cache[test_id].get(key)
        if value is None:
            missing.append(f"{test_id}.{key}")
            return "(missing)"
        return esc(value)

    text = re.sub(r"\{\{(T\d+)\.(\w+)\}\}", fill, text)
    if missing:
        print("warning: no value in the logs for:", ", ".join(missing))

    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    out = BUILD_DIR / "report.html"
    out.write_text(text, encoding="utf-8")
    return out


def count_pages(pdf_path):
    """Count '/Type /Page' objects that are not '/Type /Pages'."""
    data = pdf_path.read_bytes()
    return len(re.findall(rb"/Type\s*/Page(?![s\w])", data))


def main():
    parser = argparse.ArgumentParser(description="Build docs/report/report.pdf")
    parser.add_argument("--chrome", default=DEFAULT_CHROME, help="path to chrome.exe")
    args = parser.parse_args()

    page = build_html()
    command = [
        args.chrome,
        "--headless",
        "--disable-gpu",
        "--no-pdf-header-footer",
        f"--print-to-pdf={PDF_PATH}",
        page.as_uri(),
    ]
    # Delete the old PDF first, so a failed run can't leave a stale file
    # that looks like a fresh one.
    if PDF_PATH.exists():
        PDF_PATH.unlink()
    # check=False: Chrome's exit code is not reliable here, so we check for
    # the PDF file itself instead.
    result = subprocess.run(command, capture_output=True, text=True, timeout=180, check=False)
    if not PDF_PATH.exists():
        print("Chrome did not write the PDF.")
        print(result.stderr[-800:])
        sys.exit(1)
    print(f"PDF: {PDF_PATH}")
    print(f"Pages: {count_pages(PDF_PATH)}")


if __name__ == "__main__":
    main()
