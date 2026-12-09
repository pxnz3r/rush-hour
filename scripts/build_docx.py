"""Builds the report as a Word file: docs/report/report.docx (and a copy in submission/).

Run:  uv run --with python-docx python scripts/build_docx.py
      (run scripts/build_report.py first: it fills docs/report/build/report.html from the evidence.)

What it does:
  1. Reads the filled report HTML (the same text as the PDF).
  2. Renders the two SVG diagrams and terminal screenshots (test run, evidence runs) to PNG with headless Chrome.
  3. Writes a Word document with real heading styles, tables, code blocks, figures and a table of contents.
"""
import html
import re
import shutil
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs/report/build/report.html"
OUT = ROOT / "docs/report/report.docx"
IMG = ROOT / "docs/report/build/img"
CHROME = (
    shutil.which("chrome")
    or shutil.which("google-chrome")
    or shutil.which("chromium")
    or r"C:/Program Files/Google/Chrome/Application/chrome.exe"
)
NAVY = RGBColor(0x1F, 0x3A, 0x5F)
CODE_COL = RGBColor(0x8B, 0x1E, 0x3F)


# ---------------------------------------------------------------- screenshots (headless Chrome)
def shoot(page_html: str, name: str, w: int, h: int) -> Path:
    """Writes page_html to a file and screenshots it at 2x into IMG/name.png."""
    IMG.mkdir(parents=True, exist_ok=True)
    src = IMG / f"{name}.html"
    out = IMG / f"{name}.png"
    src.write_text(page_html, encoding="utf-8")
    subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", f"--window-size={w},{h}",
                    "--force-device-scale-factor=2", f"--screenshot={out}", src.as_uri()],
                   check=False, capture_output=True, timeout=60)
    if not out.exists():
        sys.exit(f"Chrome did not write {out}")
    return out


def terminal_shot(title: str, text: str, name: str) -> Path:
    """A screenshot of console output in a dark terminal window (PASS green, FAIL red)."""
    lines = text.rstrip("\n").split("\n")
    body = []
    for ln in lines:
        e = html.escape(ln)
        if re.search(r"\bPASS(ED)?\b|passed", ln):
            e = f'<span style="color:#5fd068">{e}</span>'
        elif re.search(r"\bFAIL(ED)?\b|error", ln, re.IGNORECASE):
            e = f'<span style="color:#ff6b6b">{e}</span>'
        elif ln.startswith("T") and ":" in ln[:6] or ln.startswith("VERDICT"):
            e = f'<span style="color:#ffd166">{e}</span>'
        body.append(e)
    width = 1060
    height = 64 + 19 * len(lines)
    page = f"""<!doctype html><html><head><meta charset="utf-8"><style>
    body{{margin:0;background:#1e1e1e;font:13px/19px Consolas,monospace;color:#d4d4d4}}
    .bar{{background:#2d2d2d;color:#bbb;font:12px Segoe UI,sans-serif;padding:7px 12px}}
    .bar b{{display:inline-block;width:11px;height:11px;border-radius:6px;margin-right:6px;vertical-align:-1px}}
    pre{{margin:0;padding:12px 14px;white-space:pre}}</style></head><body>
    <div class="bar"><b style="background:#ff5f57"></b><b style="background:#febc2e"></b><b style="background:#28c840"></b>
    &nbsp;{html.escape(title)}</div><pre>{"<br>".join(body)}</pre></body></html>"""
    return shoot(page, name, width, height)


def svg_shots(doc_html: str) -> list[Path]:
    """Each inline <svg> of the report as a PNG, styled with the report's own CSS."""
    style = "\n".join(re.findall(r"<style[^>]*>([\s\S]*?)</style>", doc_html))
    out = []
    for i, svg in enumerate(re.findall(r"<svg[\s\S]*?</svg>", doc_html), 1):
        vb = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', svg)
        w, h = (float(vb.group(1)), float(vb.group(2))) if vb else (700, 500)
        page = (f'<!doctype html><html><head><meta charset="utf-8"><style>{style}</style><style>'
                f"html,body{{margin:0;padding:0;background:#fff}} svg{{width:{w}px;height:{h}px;display:block}}"
                f"</style></head><body>{svg}</body></html>")
        out.append(shoot(page, f"figure{i}", int(w), int(h)))
    return out


# ---------------------------------------------------------------- a small HTML tree
VOID = {"br", "img", "meta", "link", "hr", "input", "col"}


class Node:
    def __init__(self, tag, attrs=None, parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs or {}), parent, []

    def cls(self):
        return self.attrs.get("class", "") or ""

    def text(self):
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = self.cur = Node("root")

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.children.append(n)
        if tag not in VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(Node(tag, attrs, self.cur))

    def handle_endtag(self, tag):
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is not self.root:
            self.cur = n.parent

    def handle_data(self, data):
        self.cur.children.append(data)


# ---------------------------------------------------------------- Word helpers
def shade(el, fill):
    pr = el.get_or_add_tcPr() if hasattr(el, "get_or_add_tcPr") else el.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    pr.append(shd)


def field(paragraph, instr):
    """A Word field (page number, table of contents); Word fills it when the file opens."""
    run = paragraph.add_run()
    for kind, txt in (("begin", None), (None, instr), ("separate", None), (None, ""), ("end", None)):
        if kind:
            fc = OxmlElement("w:fldChar")
            fc.set(qn("w:fldCharType"), kind)
            run._r.append(fc)
        elif txt is not None and txt:
            it = OxmlElement("w:instrText")
            it.set(qn("xml:space"), "preserve")
            it.text = txt
            run._r.append(it)


INLINE = {"strong", "b", "em", "i", "code", "a", "span", "br", "sub", "sup", "small", "u", "kbd", "abbr"}


def add_runs(par, node, bold=False, italic=False, code=False, size=None):
    """Adds the inline content of node to paragraph par."""
    for c in node.children if isinstance(node, Node) else [node]:
        if isinstance(c, str):
            t = re.sub(r"\s+", " ", c)
            if not t:
                continue
            r = par.add_run(t)
            r.bold, r.italic = bold or None, italic or None
            if code:
                r.font.name = "Consolas"
                r.font.size = Pt(9)
                r.font.color.rgb = CODE_COL
            elif size:
                r.font.size = size
            continue
        if c.tag == "br":
            par.add_run().add_break()
        elif c.tag == "span" and "blank" in c.cls():
            par.add_run("______________________________")
        elif c.tag in ("strong", "b"):
            add_runs(par, c, True, italic, code, size)
        elif c.tag in ("em", "i"):
            add_runs(par, c, bold, True, code, size)
        elif c.tag in ("code", "kbd"):
            add_runs(par, c, bold, italic, True, size)
        else:
            add_runs(par, c, bold, italic, code, size)


def tidy(par):
    """Trims leading/trailing spaces left by HTML whitespace."""
    runs = par.runs
    if runs:
        runs[0].text = runs[0].text.lstrip()
        runs[-1].text = runs[-1].text.rstrip()


class Writer:
    def __init__(self, doc, figures, extras):
        self.doc, self.figures, self.extras = doc, figures, extras
        self.fig_i = 0
        self.first_h1 = True

    # blocks ----------------------------------------------------------
    def blocks(self, node):
        pending = None
        for c in node.children:
            is_inline = isinstance(c, str) or c.tag in INLINE
            if is_inline:
                if isinstance(c, str) and not c.strip() and pending is None:
                    continue
                if pending is None:
                    pending = self.doc.add_paragraph()
                add_runs(pending, c)
                continue
            if pending is not None:
                tidy(pending)
                pending = None
            self.block(c)
        if pending is not None:
            tidy(pending)

    def block(self, n):
        t = n.tag
        if t in ("style", "script", "head", "title", "svg"):
            return
        if t == "h1":
            title = re.sub(r"\s+", " ", n.text()).strip()
            # The extra sections go in just before the section that follows them.
            for before, fn in self.extras:
                if title.startswith(before):
                    fn(self.doc)
            if not self.first_h1 and "cont" not in n.cls():
                self.doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
            self.first_h1 = False
            self.doc.add_heading(title, 1)
        elif t in ("h2", "h3", "h4"):
            self.doc.add_heading(re.sub(r"\s+", " ", n.text()).strip(), int(t[1]))
        elif t == "p":
            p = self.doc.add_paragraph()
            add_runs(p, n)
            tidy(p)
        elif t in ("ul", "ol"):
            k = 0
            for li in n.children:
                if isinstance(li, Node) and li.tag == "li":
                    k += 1
                    if t == "ul":
                        p = self.doc.add_paragraph(style="List Bullet")
                    else:
                        p = self.doc.add_paragraph()
                        p.paragraph_format.left_indent = Cm(0.9)
                        p.paragraph_format.first_line_indent = Cm(-0.6)
                        p.add_run(f"{k}.\t")
                    add_runs(p, li)
                    tidy(p)
        elif t == "pre":
            self.code_block(n.text())
        elif t == "table":
            self.table(n)
        elif t == "figure":
            self.figure(n)
        elif t == "hr":
            pass
        else:
            self.blocks(n)

    def code_block(self, text):
        p = self.doc.add_paragraph()
        p.paragraph_format.left_indent = Cm(0.3)
        p.paragraph_format.space_after = Pt(8)
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        shade(p._p, "F3F4F7")
        lines = text.strip("\n").split("\n")
        for i, ln in enumerate(lines):
            r = p.add_run(ln)
            r.font.name = "Consolas"
            r.font.size = Pt(8)
            if i < len(lines) - 1:
                r.add_break()

    def rows(self, n):
        for c in n.children:
            if isinstance(c, Node):
                if c.tag == "tr":
                    yield c
                elif c.tag in ("thead", "tbody", "tfoot"):
                    yield from self.rows(c)

    def table(self, n):
        rows = list(self.rows(n))
        if not rows:
            return
        cells = [[c for c in r.children if isinstance(c, Node) and c.tag in ("td", "th")] for r in rows]
        ncol = max(len(r) for r in cells)
        tb = self.doc.add_table(rows=len(rows), cols=ncol)
        tb.style = "Table Grid"
        tb.alignment = WD_TABLE_ALIGNMENT.CENTER
        for i, row in enumerate(cells):
            head = all(c.tag == "th" for c in row)
            for j, c in enumerate(row):
                cell = tb.cell(i, j)
                p = cell.paragraphs[0]
                p.alignment = WD_ALIGN_PARAGRAPH.LEFT
                p.paragraph_format.space_after = Pt(0)
                add_runs(p, c, bold=head, size=Pt(10))
                for r in p.runs:
                    if not r.font.size:
                        r.font.size = Pt(10)
                tidy(p)
                if head:
                    shade(cell._tc, "DCE4F0")
        self.doc.add_paragraph()

    def figure(self, n):
        cap = next((c for c in n.children if isinstance(c, Node) and ("caption" in c.cls() or c.tag == "figcaption")), None)
        if self.fig_i < len(self.figures):
            self.picture(self.figures[self.fig_i], 16)
            self.fig_i += 1
        if cap is not None:
            self.caption(cap)

    def picture(self, path, width_cm):
        p = self.doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.add_run().add_picture(str(path), width=Cm(width_cm))

    def caption(self, node_or_text):
        p = self.doc.add_paragraph(style="Caption")
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        if isinstance(node_or_text, str):
            p.add_run(node_or_text)
        else:
            add_runs(p, node_or_text)
            tidy(p)


# ---------------------------------------------------------------- the document
def cover(doc, tree):
    cov = None

    def find(n):
        nonlocal cov
        for c in n.children:
            if isinstance(c, Node):
                if "cover" in c.cls().split():
                    cov = c
                    return
                find(c)
    find(tree)
    get = lambda cls: next((re.sub(r"\s+", " ", c.text()).strip() for c in cov.children
                            if isinstance(c, Node) and cls in c.cls().split()), "")
    for _ in range(4):
        doc.add_paragraph()
    for text, size, bold, col in ((get("course"), 14, False, None), (get("ass"), 12, False, None),
                                  ("", 10, False, None), (get("title"), 26, True, NAVY), (get("sub"), 13, False, None)):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(text)
        r.font.size, r.bold = Pt(size), bold or None
        if col:
            r.font.color.rgb = col
    for _ in range(3):
        doc.add_paragraph()
    metas = [c for c in cov.children if isinstance(c, Node) and "meta" in c.cls().split()]
    if metas:
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        add_runs(p, metas[0])
        tidy(p)
    members = next((c for c in cov.children if isinstance(c, Node) and c.tag == "table"), None)
    if members is not None:
        w = Writer(doc, [], [])
        w.table(members)
        for row in doc.tables[-1].rows:
            row.height = Cm(0.9)
    for m in metas[1:]:
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        add_runs(p, m)
        tidy(p)
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    doc.add_heading("Contents", 1)
    field(doc.add_paragraph(), r'TOC \o "1-2" \h \z \u')
    note = doc.add_paragraph()
    r = note.add_run("(If the contents list is empty, right-click it and choose Update Field.)")
    r.italic, r.font.size = True, Pt(8)
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    return cov


def run_tests() -> str:
    r = subprocess.run(["uv", "run", "pytest", "-v", "-p", "no:cacheprovider", "--no-header"], cwd=ROOT,
                       capture_output=True, text=True, timeout=300, check=False)
    lines = [ln for ln in r.stdout.splitlines() if ln.strip()]
    keep = [re.sub(r"\s+\[\s*\d+%\]$", "", ln).replace("tests/", "") for ln in lines if "::" in ln or "passed" in ln]
    return "$ uv run pytest -v\n" + "\n".join(keep)


def log_tail(name: str, n: int) -> str:
    lines = (ROOT / "docs/evidence" / f"{name}.log").read_text(encoding="utf-8").splitlines()
    return "\n".join([lines[0], "..."] + [ln for ln in lines[-n:]])


def main():
    if not SRC.exists():
        sys.exit("Run scripts/build_report.py first (it writes docs/report/build/report.html).")
    raw = SRC.read_text(encoding="utf-8")
    print("rendering figures and screenshots ...")
    figures = svg_shots(raw)
    shots = [
        (terminal_shot("Terminal: uv run pytest -v", run_tests(), "shot_tests"),
         "Screenshot 1. The full test suite: every scenario test passes (T12 is skipped unless RUSHHOUR_UNSAFE=1)."),
        (terminal_shot("Terminal: T9 heavy demand rush", log_tail("T9", 16), "shot_t9"),
         "Screenshot 2. T9 heavy demand stress run: 100 concurrent customers submit orders; all invariants hold and the verdict is PASS."),
        (terminal_shot("Terminal: T11 shutdown under load", log_tail("T11", 16), "shot_t11"),
         "Screenshot 3. T11 shutdown under load: store closes mid-rush, rejects new submits, finalizes every accepted order, and passes I1-I7."),
        (terminal_shot("Terminal: T12 with the locks removed (unsafe build)", log_tail("T12", 8), "shot_t12"),
         "Screenshot 4. T12 with the locks removed: multiple customers claim the last unit and stock drops below zero, showing the race the locks prevent."),
    ]
    views = [
        (ROOT / "docs/media/rush-hour-diorama.png",
         "Screenshot 5. The Rush Hour 3D view: each walking figure is one customer thread's order, timed from the core's own events."),
        (ROOT / "docs/media/rush-hour-aisles.png",
         "Screenshot 6. Store aisles with per-product stock counters, lock indicators, and the golden mango spotlight."),
        (ROOT / "cook/wip/diorama/r6/A03.png",
         "Screenshot 7. The packing bay: three stations (the semaphore's 3 permits) with their lit sockets and the wait line."),
    ]
    views = [(p, c) for p, c in views if p.exists()]

    def add_run_shots(doc):
        doc.add_heading("Screenshots of the runs", 2)
        doc.add_paragraph("The screenshots below were taken from the commands in section 10 on the submitted code.")
        w = Writer(doc, [], [])
        for path, cap in shots:
            w.picture(path, 16)
            w.caption(cap)

    def add_view_shots(doc):
        if not views:
            return
        doc.add_heading("Screenshots of the 3D view", 2)
        doc.add_paragraph("The browser view (web/) connects to the bridge (rushhour.serve) and only displays the "
                          "core's state; it never decides an outcome.")
        w = Writer(doc, [], [])
        for path, cap in views:
            w.picture(path, 16)
            w.caption(cap)

    doc = Document()
    sec = doc.sections[0]
    sec.page_height, sec.page_width = Cm(29.7), Cm(21.0)
    for side in ("left_margin", "right_margin"):
        setattr(sec, side, Cm(2.2))
    sec.top_margin, sec.bottom_margin = Cm(2.0), Cm(2.0)
    st = doc.styles
    # Times New Roman 12 pt, justified body text (tables and code stay left-aligned).
    st["Normal"].font.name = "Times New Roman"
    st["Normal"].font.size = Pt(12)
    st["Normal"].paragraph_format.space_after = Pt(6)
    st["Normal"].paragraph_format.line_spacing = 1.15
    st["Normal"].paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    for lvl, size in ((1, 17), (2, 13), (3, 11.5)):
        h = st[f"Heading {lvl}"]
        h.font.name, h.font.size, h.font.color.rgb = "Times New Roman", Pt(size), NAVY
        h.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
        h.paragraph_format.space_before = Pt(14 if lvl == 1 else 10)
        h.paragraph_format.keep_with_next = True
    st["Caption"].font.size = Pt(9)

    tree = Tree()
    tree.feed(re.sub(r"<!--[\s\S]*?-->", "", raw))
    body = next((c for c in tree.root.children if isinstance(c, Node) and c.tag == "html"), tree.root)
    body = next((c for c in body.children if isinstance(c, Node) and c.tag == "body"), body)
    cov = cover(doc, body)
    body.children = [c for c in body.children if c is not cov]

    w = Writer(doc, figures, [("10 ", add_run_shots), ("11 ", add_view_shots)])
    w.blocks(body)

    # Footer: title and page number, from page 2 on.
    sec.different_first_page_header_footer = True
    fp = sec.footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = fp.add_run("Rush Hour  |  CSC-320 Assignment 3  |  page ")
    r.font.size = Pt(8)
    field(fp, "PAGE")

    # Header on every page after the cover (the brief: every sheet carries each member's name, class,
    # section, department and roll number). Names come from the gitignored members.json.
    mfile = ROOT / "docs/report/members.json"
    if mfile.exists():
        import json
        mdata = json.loads(mfile.read_text(encoding="utf-8"))
        ms = mdata.get("members", [])
        class_name = mdata.get("class_name", "BS(CS)")
        hp = sec.header.paragraphs[0]
        hp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        line1 = "   |   ".join(f"{m['name']} ({m['roll']})" for m in ms)
        dept = ms[0].get("department", "") if ms else ""
        sect = ms[0].get("section", "") if ms else ""
        r = hp.add_run(line1)
        r.font.size = Pt(8)
        r.add_break()
        r2 = hp.add_run(f"Class {class_name}   |   Section {sect}   |   Department of {dept}")
        r2.font.size = Pt(8)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    sub = ROOT / "submission"
    sub.mkdir(exist_ok=True)
    shutil.copy(OUT, sub / "Rush-Hour-Report.docx")
    print(f"DOCX: {OUT}  (copy in submission/)")


if __name__ == "__main__":
    main()
