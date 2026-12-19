import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from gen_f2 import arc, glyph, heart, wrap, OUT, CY, CYD, PK, PKD, PL

ROWS = [
    ("claude", "agent-watch", "needs_input", "4m"),
    ("codex", "seed", "stalled", "12m"),
    ("antigravity", "arcane-duel", "error", "2m"),
]
RING = ["needs_input", "stalled", "error", "working", "working", "done"]
HNAME = {"claude": ("CLAUDE", 60), "codex": ("CODEX", 52), "antigravity": ("ANTIGRAVITY", 94)}
STATE = {"needs_input": "NEEDS YOU", "stalled": "SILENT", "error": "ERROR"}


def f3b():
    b = []
    for i, st in enumerate(RING):
        col = PK if st in STATE else (CY if st == "working" else PKD)
        b.append(f'<path d="{arc(i*60+4, i*60+56, 220)}" fill="none" stroke="{col}" stroke-width="5" stroke-linecap="round"/>')
    b.append(f'<text x="228" y="64" text-anchor="middle" fill="{PK}" font-size="16" font-weight="700" letter-spacing="2">FRI 18 DEC</text>')
    b.append(f'<text x="228" y="132" text-anchor="middle" fill="{CY}" font-size="66" font-weight="700" letter-spacing="-1">14:37</text>')
    y = 160
    for harness, label, st, age in ROWS:
        name, w = HNAME[harness]
        b.append(f'<rect x="50" y="{y}" width="356" height="58" rx="22" fill="{PL}"/>')
        b.append(glyph(st, 76, y + 29, 9))
        b.append(f'<text x="96" y="{y+27}" fill="{CY}" font-size="21" font-weight="700">{label}</text>')
        b.append(f'<text x="388" y="{y+27}" text-anchor="end" fill="{CY}" font-size="20" font-weight="700">{age}</text>')
        b.append(f'<rect x="96" y="{y+35}" width="{w}" height="17" rx="5" fill="{CYD}"/>')
        b.append(f'<text x="{96 + w/2}" y="{y+48}" text-anchor="middle" fill="{CY}" font-size="11" font-weight="800" letter-spacing="0.6">{name}</text>')
        b.append(f'<text x="{96 + w + 8}" y="{y+49}" fill="{PK}" font-size="13" font-weight="700" letter-spacing="1">{STATE[st]}</text>')
        y += 64
    b.append(glyph("working", 160, 370, 9))
    b.append(glyph("working", 176, 370, 9))
    b.append(f'<text x="190" y="376" fill="{CYD}" font-size="16" font-weight="700">2 working · 1 done</text>')
    b.append(heart(180, 404, 8))
    b.append(f'<text x="194" y="414" fill="{CY}" font-size="22" font-weight="700">72</text>')
    b.append(f'<rect x="246" y="398" width="20" height="11" rx="2" fill="{PK}"/><rect x="266" y="401" width="3" height="5" fill="{PK}"/>')
    b.append(f'<text x="274" y="414" fill="{CY}" font-size="22" font-weight="700">84%</text>')
    return wrap("\n".join(b), "F3b Stack with harness")


svg = f3b()
with open(os.path.join(OUT, "F3b-stack-harness.svg"), "w", encoding="utf-8") as fh:
    fh.write(svg)
old = open(os.path.join(OUT, "F3-stack.svg"), encoding="utf-8").read()
html = ("<!doctype html><html><head><meta charset='utf-8'><style>body{margin:0;background:#0b0b0d;color:#aaa;"
        "font-family:'Segoe UI',sans-serif;display:flex;gap:36px;padding:32px;justify-content:center}"
        ".c{width:456px}h2{color:#5FD8E6;margin:14px 0 4px;font-size:22px}p{margin:0;font-size:14px}</style></head><body>"
        f"<div class='c'>{old}<h2>F3 · before</h2><p>Harness mark only; CL and CX look alike.</p></div>"
        f"<div class='c'>{svg}<h2>F3b · session + harness</h2><p>Line 1: session name (folder) and age. Line 2: harness spelled out, then state.</p></div>"
        "</body></html>")
with open(os.path.join(OUT, "F3-vs-F3b.html"), "w", encoding="utf-8") as fh:
    fh.write(html)
print("ok")
