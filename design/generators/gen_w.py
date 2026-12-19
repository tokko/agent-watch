# -*- coding: utf-8 -*-
"""agent-watch W-series mockups: W1 face ambient, W2 session list, W3 session
messages (+ unrolled thread strip), W4 messages offline.

D20 palette and helpers come from gen_f2.py, F3b row data from gen_f3b.py (both
next to this file). Only their definitions are loaded: their file-writing tails
are not executed, so no existing mockup is rewritten.

Run:      python gen_w.py               -> writes SVG + W1-W4.html into mockups/
Measure:  python gen_w.py --lit <png>   -> on-pixel ratio of a 456x456 render
Worst:    python gen_w.py --worst <svg> -> worst-case ambient frame for the lit
          budget (visual-spec section 4); written where you say, not a mockup
Output is deterministic (no clock, no randomness). Line breaks are computed
here with Segoe UI metrics and written into the SVG, so they do not move with
the render font. Edge on this PC draws weights 400/700 of the F2 font stack in
Roboto and 600/800 in Segoe UI (checked with a font test render); Roboto runs
about 2 % narrower than the measuring font, so nothing overflows.
"""
import math
import os
import sys
import types

from PIL import ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))


def load_defs(name, stop_marker):
    """Load a sibling generator's definitions without running its writers."""
    path = os.path.join(HERE, name + ".py")
    with open(path, encoding="utf-8") as fh:
        src = fh.read()
    head = src[:src.index(stop_marker)]          # ValueError if the generator changed shape
    mod = types.ModuleType(name)
    mod.__file__ = path
    sys.modules[name] = mod
    exec(compile(head, path, "exec"), mod.__dict__)
    return mod


F2 = load_defs("gen_f2", "\nfaces = {")
F3B = load_defs("gen_f3b", "\nsvg = f3b()")

OUT, FONT = F2.OUT, F2.FONT
BG, CY, CYD, PK, PKD, PL = F2.BG, F2.CY, F2.CYD, F2.PK, F2.PKD, F2.PL
arc, glyph = F2.arc, F2.glyph
C = 228

FONT_DIR = r"C:\Windows\Fonts"
FONT_FILES = {400: "segoeui.ttf", 600: "seguisb.ttf", 700: "segoeuib.ttf", 800: "seguibl.ttf"}
_fonts = {}

# One fleet for every frame (same moment as F3b: Fri 18 Dec, 14:37).
FLEET = [
    ("agent-watch", "claude", "needs_input", "4m"),
    ("seed", "codex", "stalled", "12m"),
    ("arcane-duel", "antigravity", "error", "2m"),
    ("umbra", "claude", "working", "34m"),
    ("umbra", "codex", "working", "8m"),
    ("seed", "antigravity", "done", "21m"),
]
HARNESS = {"claude": "CLAUDE", "codex": "CODEX", "antigravity": "ANTIGRAVITY"}
WORD = {"needs_input": "NEEDS YOU", "stalled": "SILENT", "error": "ERROR",
        "working": "WORKING", "done": "DONE", "idle": "IDLE"}
ALERT = ("needs_input", "stalled", "error")

THREAD = [
    ("user", "14:02", "Add the three attention row sources and wire them to the snapshot store."),
    ("agent", "14:09", "Added AttentionRowSource for row 0 to row 2. Each one reads the top three sessions by "
                       "urgency from the snapshot store and publishes label, age and a state code. [...] "
                       "Manifest entries are in place for all three. Next I want to confirm the build."),
    ("user", "14:21", "Good. Make row 3 show +N more above three alerts."),
    ("agent", "14:33", "Row 3 now shows +N more above three alerts. Next I need to run the Wear build "
                       "to check the manifest."),
]
ASK = ("APPROVE?", "Bash: gradlew :wear:assembleDebug")


# ---------- text ----------
def font(size, weight):
    key = (size, weight)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(os.path.join(FONT_DIR, FONT_FILES[weight]), size)
    return _fonts[key]


def tw(s, size, weight=700, ls=0.0):
    return font(size, weight).getlength(s) + ls * len(s)


def n(v):
    r = round(float(v), 1)
    return str(int(r)) if r == int(r) else f"{r:.1f}"


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def T(x, y, s, size, fill, w=700, anchor=None, ls=None, extra=""):
    a = f' text-anchor="{anchor}"' if anchor else ""
    sp = f' letter-spacing="{ls}"' if ls is not None else ""
    return (f'<text x="{n(x)}" y="{n(y)}"{a} fill="{fill}" font-size="{size}" '
            f'font-weight="{w}"{sp}{extra}>{esc(s)}</text>')


def wrap_lines(text, size, weight, maxw):
    lines, cur = [], ""
    for word in text.split(" "):
        trial = word if not cur else cur + " " + word
        if tw(trial, size, weight) <= maxw:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def clamp(lines, limit, size, weight, maxw, tail_w):
    """Keep `limit` lines; the last one ends with an ellipsis and leaves room for 'more'."""
    if len(lines) <= limit:
        return lines, False
    keep = lines[:limit]
    words = keep[-1].split(" ")
    while len(words) > 1 and tw(" ".join(words) + "\u2026", size, weight) + tail_w > maxw:
        words.pop()
    keep[-1] = " ".join(words) + "\u2026"
    return keep, True


# ---------- shapes ----------
def glyph_outline(kind, x, y, s, col=PK, sw=2.0):
    if kind == "needs_input":
        return (f'<polygon points="{n(x)},{n(y-s)} {n(x+s)},{n(y)} {n(x)},{n(y+s)} {n(x-s)},{n(y)}" '
                f'fill="none" stroke="{col}" stroke-width="{sw}" stroke-linejoin="round"/>')
    if kind == "stalled":
        return (f'<polygon points="{n(x)},{n(y-s)} {n(x+s*1.15)},{n(y+s*0.85)} {n(x-s*1.15)},{n(y+s*0.85)}" '
                f'fill="none" stroke="{col}" stroke-width="{sw}" stroke-linejoin="round"/>')
    if kind == "error":
        d = s * 0.8
        return (f'<path d="M{n(x-d)} {n(y-d)} L{n(x+d)} {n(y+d)} M{n(x+d)} {n(y-d)} L{n(x-d)} {n(y+d)}" '
                f'stroke="{col}" stroke-width="{n(sw+0.6)}" stroke-linecap="round"/>')
    return ""


def quiet_glyph(kind, x, y, s):
    if kind == "working":
        return f'<circle cx="{n(x)}" cy="{n(y)}" r="{n(s*0.6)}" fill="{CY}"/>'
    if kind == "done":
        return (f'<path d="M{n(x-s*0.7)} {n(y)} L{n(x-s*0.15)} {n(y+s*0.55)} L{n(x+s*0.75)} {n(y-s*0.55)}" '
                f'fill="none" stroke="{CY}" stroke-width="{n(s*0.32)}" stroke-linecap="round" stroke-linejoin="round"/>')
    return f'<circle cx="{n(x)}" cy="{n(y)}" r="{n(s*0.55)}" fill="none" stroke="{CY}" stroke-width="{n(s*0.3)}"/>'


def no_link_glyph(x, y, s, col=PK, sw=2.2):
    d = s * 0.72
    return (f'<circle cx="{n(x)}" cy="{n(y)}" r="{n(s)}" fill="none" stroke="{col}" stroke-width="{sw}"/>'
            f'<path d="M{n(x-d)} {n(y+d)} L{n(x+d)} {n(y-d)}" stroke="{col}" stroke-width="{sw}" stroke-linecap="round"/>')


def phone(x, y, h=30, col=CY, sw=2.4):
    w = h * 0.58
    return (f'<rect x="{n(x-w/2)}" y="{n(y-h/2)}" width="{n(w)}" height="{n(h)}" rx="{n(h*0.15)}" '
            f'fill="none" stroke="{col}" stroke-width="{sw}"/>'
            f'<path d="M{n(x-w*0.17)} {n(y+h/2-h*0.17)} H{n(x+w*0.17)}" stroke="{col}" stroke-width="{sw}" stroke-linecap="round"/>')


def tag(x, y, name, h=24, size=16, filled=True, pad=8):
    """Harness / role tag. Returns (svg, width)."""
    w = round(tw(name, size, 800, 0.6) + 2 * pad)
    box = (f'<rect x="{n(x)}" y="{n(y)}" width="{w}" height="{h}" rx="{n(h*0.3)}" fill="{CYD}"/>' if filled else
           f'<rect x="{n(x+0.75)}" y="{n(y+0.75)}" width="{n(w-1.5)}" height="{n(h-1.5)}" rx="{n(h*0.3)}" '
           f'fill="none" stroke="{CYD}" stroke-width="1.5"/>')
    txt = T(x + w / 2, y + h / 2 + size * 0.355, name, size, CY, 800, "middle", 0.6)
    return box + txt, w


def rounded_path(pts, corners, rc):
    def toward(p, q):
        dx, dy = q[0] - p[0], q[1] - p[1]
        length = math.hypot(dx, dy)
        t = min(rc / length, 1.0)
        return p[0] + dx * t, p[1] + dy * t

    d = []
    for i, p in enumerate(pts):
        cmd = "L" if d else "M"
        if i in corners:
            a, b = toward(p, pts[i - 1]), toward(p, pts[(i + 1) % len(pts)])
            d.append(f"{cmd}{a[0]:.1f} {a[1]:.1f} Q{p[0]:.1f} {p[1]:.1f} {b[0]:.1f} {b[1]:.1f}")
        else:
            d.append(f"{cmd}{p[0]:.1f} {p[1]:.1f}")
    return " ".join(d) + " Z"


def cap_path(x0, x1, ytop, R=220, rc=14):
    """One segment of the pinned edge bar: the part of the circle (C, C, R) below
    ytop, optionally cut by vertical edges x0 / x1. Corners are rounded."""
    half = math.sqrt(R * R - (ytop - C) ** 2)
    xl, xr = C - half, C + half
    a = max(x0, xl) if x0 is not None else xl
    b = min(x1, xr) if x1 is not None else xr

    def on(theta):
        return C + R * math.cos(math.radians(theta)), C + R * math.sin(math.radians(theta))

    def ang(x, y):
        return math.degrees(math.atan2(y - C, x - C))

    def yarc(x):
        return C + math.sqrt(R * R - (x - C) ** 2)

    pts, corners = [(a, ytop), (b, ytop)], {0, 1}
    if b < xr - 0.01:
        pts.append((b, yarc(b)))
        corners.add(2)
    th0 = ang(*pts[-1])
    left_cut = a > xl + 0.01
    th1 = ang(a, yarc(a)) if left_cut else ang(a, ytop)
    step = math.degrees(rc / R)
    t = th0 + step
    while t < th1 - step:
        pts.append(on(t))
        t += 2.0
    pts.append(on(th1 - step))
    if left_cut:
        pts.append((a, yarc(a)))
        corners.add(len(pts) - 1)
    return rounded_path(pts, corners, rc)


def frame(body, title, pid, defs=""):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 456 456" width="456" height="456" font-family="{FONT}">
<title>{title}</title>
<defs><clipPath id="{pid}-face"><circle cx="228" cy="228" r="228"/></clipPath>{defs}</defs>
<rect width="456" height="456" fill="#111"/>
<g clip-path="url(#{pid}-face)">
<circle cx="228" cy="228" r="228" fill="{BG}"/>
{body}
</g>
</svg>'''


# ---------- W1: face, ambient (same slots and positions as F3b) ----------
def w1():
    b = []
    for i, st in enumerate(F3B.RING):                       # ring pulled in to r 215, 2 px
        col = PK if st in F3B.STATE else (CYD if st == "working" else PKD)
        b.append(f'<path d="{arc(i*60+4, i*60+56, 215)}" fill="none" stroke="{col}" stroke-width="2" stroke-linecap="round"/>')
    b.append(T(228, 64, "FRI 18 DEC", 16, PK, 700, "middle", 2))
    b.append('<text x="228" y="132" text-anchor="middle" fill="none" stroke="%s" stroke-width="2" '
             'stroke-linejoin="round" font-size="66" font-weight="700" letter-spacing="-1">14:37</text>' % CY)
    y = 160
    for harness, label, st, age in F3B.ROWS:
        name, w = F3B.HNAME[harness]
        b.append(f'<rect x="50.75" y="{n(y+0.75)}" width="354.5" height="56.5" rx="21.25" fill="none" '
                 f'stroke="{PK}" stroke-opacity="0.55" stroke-width="1.5"/>')
        b.append(glyph_outline(st, 76, y + 29, 9))
        b.append(T(96, y + 27, label, 21, CY))
        b.append(T(388, y + 27, age, 20, CY, 700, "end"))
        b.append(f'<rect x="96.75" y="{n(y+35.75)}" width="{n(w-1.5)}" height="15.5" rx="4.25" fill="none" '
                 f'stroke="{CYD}" stroke-width="1.5"/>')
        b.append(T(96 + w / 2, y + 48, name, 11, CY, 800, "middle", 0.6))
        b.append(T(96 + w + 8, y + 49, F3B.STATE[st], 13, PK, 700, None, 1))
        y += 64
    for cx in (160, 176):                                   # working dots: outlines
        b.append(f'<circle cx="{cx}" cy="370" r="4.6" fill="none" stroke="{CY}" stroke-width="1.5"/>')
    b.append(T(190, 376, "2 working \u00b7 1 done", 16, CYD))
    return frame("\n".join(b), "W1 Face, ambient", "w1")


def w1_worst():
    """Worst-case ambient content for the lit-pixel budget (visual-spec section 4)."""
    saved = F3B.ROWS
    F3B.ROWS = [("antigravity", "arcane-duel2", "needs_input", "59m"),
                ("antigravity", "agent-watch2", "stalled", "59m"),
                ("antigravity", "umbra-engine", "error", "59m")]
    try:
        svg = w1()
    finally:
        F3B.ROWS = saved
    return (svg.replace(">14:37<", ">08:08<").replace("FRI 18 DEC", "WED 28 SEP")
               .replace("2 working \u00b7 1 done", "12 working \u00b7 10 done"))


# ---------- shared app-screen parts ----------
def status_time(text):
    return T(228, 32, text, 20, CY, 600, "middle")


def title_line(label, st, y=60):
    lw = tw(label, 24, 700)
    x = 228 - (lw + 26) / 2
    g = glyph(st, x + 8, y - 8, 8) if st in ALERT else quiet_glyph(st, x + 8, y - 8, 9)
    return g + T(x + 26, y, label, 24, CY)


def scroll_bar(a0, a1):
    return (f'<path d="{arc(78, 102, 222)}" fill="none" stroke="{CYD}" stroke-width="4" stroke-linecap="round"/>'
            f'<path d="{arc(a0, a1, 222)}" fill="none" stroke="{CY}" stroke-width="4" stroke-linecap="round"/>')


def bubble(y, role, when, text, harness="CLAUDE", limit=3, footer=None):
    """Message bubble. Returns (svg, height). Agent: plum fill, left. User: outline, right."""
    agent = role == "agent"
    x0 = 46 if agent else 68
    w = 342
    inner = w - 28
    lines, cut = clamp(wrap_lines(text, 24, 400, inner), limit, 24, 400, inner, tw(" more", 20, 700))
    h = 46 + 30 * len(lines) + (28 if footer else 0)
    b = []
    if agent:
        b.append(f'<rect x="{x0}" y="{n(y)}" width="{w}" height="{h}" rx="18" fill="{PL}"/>')
        tg, _ = tag(x0 + 14, y + 10, harness)
    else:
        b.append(f'<rect x="{x0+0.75}" y="{n(y+0.75)}" width="{w-1.5}" height="{h-1.5}" rx="17.25" fill="none" '
                 f'stroke="{CYD}" stroke-width="1.5"/>')
        tg, _ = tag(x0 + 14, y + 10, "YOU", filled=False)
    b.append(tg)
    b.append(T(x0 + w - 14, y + 29, when, 20, CYD, 700, "end"))
    for i, line in enumerate(lines):
        more = (f'<tspan fill="{CYD}" font-size="20" font-weight="700"> more</tspan>'
                if cut and i == len(lines) - 1 else "")
        b.append(f'<text x="{x0+14}" y="{n(y+63+30*i)}" fill="{CY}" font-size="24" font-weight="400">{esc(line)}{more}</text>')
    if footer:
        b.append(T(x0 + 14, y + h - 14, footer, 20, CYD, 700))
    return "\n".join(b), h


def ask_card(y, kind, text, right, right_dim=False):
    lines = wrap_lines(text, 24, 400, 364 - 28)
    h = 50 + 30 * len(lines)
    b = [f'<rect x="47" y="{n(y+1)}" width="362" height="{h-2}" rx="19" fill="{PL}" stroke="{PK}" stroke-width="2"/>',
         glyph("needs_input", 70, y + 24, 8),
         T(86, y + 30, kind, 18, PK, 700, None, 1),
         T(392, y + 30, right, 18 if right_dim else 20, CYD if right_dim else CY, 700, "end")]
    for i, line in enumerate(lines):
        b.append(T(60, y + 63 + 30 * i, line, 24, CY, 400))
    return "\n".join(b), h


def cap_three(ytop=350):
    """Pinned edge bar: Deny | open on phone | Approve."""
    return "\n".join([
        f'<path d="{cap_path(None, 174, ytop)}" fill="none" stroke="{CY}" stroke-width="2"/>',
        T(130, ytop + 38, "Deny", 20, CY, 700, "middle"),
        f'<path d="{cap_path(182, 266, ytop)}" fill="none" stroke="{CYD}" stroke-width="2"/>',
        phone(224, ytop + 36, 30),
        f'<path d="{cap_path(274, None, ytop)}" fill="{CY}"/>',
        T(325, ytop + 38, "Approve", 20, "#000", 700, "middle"),
    ])


def cap_single(ytop=350, label="Open on phone"):
    lw = tw(label, 22, 700)
    x = 228 - (lw + 30) / 2
    return "\n".join([
        f'<path d="{cap_path(None, None, ytop)}" fill="none" stroke="{CY}" stroke-width="2"/>',
        phone(x + 9, ytop + 37, 30),
        T(x + 30, ytop + 45, label, 22, CY),
    ])


# ---------- W2: session list ----------
def list_row(y, label, harness, st, age):
    x0, w, h = 46, 364, 90
    loud = st in ALERT
    b = []
    if loud:
        b.append(f'<rect x="{x0}" y="{y}" width="{w}" height="{h}" rx="26" fill="{PL}"/>')
        b.append(glyph(st, x0 + 34, y + 45, 12))
    else:
        b.append(f'<rect x="{x0+0.75}" y="{y+0.75}" width="{w-1.5}" height="{h-1.5}" rx="25.25" fill="none" '
                 f'stroke="{CYD}" stroke-width="1.5"/>')
        b.append(quiet_glyph(st, x0 + 34, y + 45, 12))
    b.append(T(x0 + 62, y + 39, label, 28, CY))
    b.append(T(x0 + w - 18, y + 39, age, 24, CY if loud else CYD, 700, "end"))
    tg, tgw = tag(x0 + 62, y + 51, HARNESS[harness])
    b.append(tg)
    b.append(T(x0 + 62 + tgw + 10, y + 70, WORD[st], 18, PK if loud else CYD, 700, None, 1))
    return "\n".join(b)


def w2():
    b = [status_time("14:37"),
         f'<text x="228" y="66" text-anchor="middle" font-size="18" font-weight="700" letter-spacing="1.5">'
         f'<tspan fill="{PK}">3 NEED YOU</tspan><tspan fill="{CYD}"> \u00b7 6 SESSIONS</tspan></text>']
    y = 82
    for i, (label, harness, st, age) in enumerate(FLEET[:4]):
        row = list_row(y, label, harness, st, age)
        if i == 3:      # peeking row: the list scales and fades what enters at the edge
            row = f'<g transform="translate(228 {y}) scale(0.84) translate(-228 {-y})" opacity="0.7">{row}</g>'
        b.append(row)
        y += 96
    b.append(scroll_bar(78, 86))
    return frame("\n".join(b), "W2 Session list", "w2")


# ---------- W3 / W4: session messages ----------
def w3():
    role, when, text = THREAD[-1]
    bub, bh = bubble(90, role, when, text)
    card, ch = ask_card(90 + bh + 8, ASK[0], ASK[1], "4m")
    assert 90 + bh + 8 + ch <= 344, (bh, ch)   # 6 px clear of the pinned bar at y 350
    b = [status_time("14:37"), title_line("agent-watch", "needs_input"), bub, card, cap_three(), scroll_bar(94, 102)]
    return frame("\n".join(b), "W3 Session messages", "w3")


def w4():
    role, when, text = THREAD[-1]
    bub, bh = bubble(90, role, when, text)
    card, ch = ask_card(90 + bh + 8, ASK[0], ASK[1], "asked 14:33", right_dim=True)
    line = "OFFLINE \u00b7 COPY 18M OLD"
    lw = tw(line, 17, 700, 1)
    x = 228 - (lw + 22) / 2
    b = [status_time("14:52"), title_line("agent-watch", "needs_input"),
         no_link_glyph(x + 7, 76, 6.5), T(x + 22, 82, line, 17, PK, 700, None, 1),
         f'<g opacity="0.55">{bub}\n{card}</g>', cap_single(), scroll_bar(94, 102)]
    return frame("\n".join(b), "W4 Session messages, offline", "w4")


def w3_strip():
    """The same thread unrolled: every item of the scroll content, oldest first."""
    W = 700
    b, notes = [], []
    y = 24
    chip = "Older messages on phone"
    cw = tw(chip, 20, 700) + 62
    cx = 228 - cw / 2
    b.append(f'<rect x="{n(cx)}" y="{y}" width="{n(cw)}" height="44" rx="22" fill="none" stroke="{CYD}" stroke-width="1.5"/>')
    b.append(phone(cx + 26, y + 22, 24, CY, 2.0))
    b.append(T(cx + 44, y + 29, chip, 20, CY))
    notes.append((y + 22, "top of the thread: the phone has the rest"))
    y += 56
    spans = []
    for i, (role, when, text) in enumerate(THREAD):
        expanded = i == 1
        svg, h = bubble(y, role, when, text, limit=99 if expanded else 3,
                        footer="cut \u00b7 full text on phone" if expanded else None)
        b.append(svg)
        spans.append((y, y + h))
        if i == 0:
            notes.append((y + h / 2, "user prompt: outline, right"))
        elif i == 1:
            notes.append((y + h / 2, "agent reply, opened by a tap: the full stored text, "
                                     "500 characters at most (shorter in this drawing)"))
        elif i == 3:
            notes.append((y + h / 2, "closed: 3 lines, then \u2026 more"))
        y += h + 8
    card, ch = ask_card(y, ASK[0], ASK[1], "4m")
    b.append(card)
    notes.append((y + ch / 2, "open ask: always the last item"))
    rest0, rest1 = spans[-1][0], y + ch
    y += ch + 20
    b.append(f'<path d="M20 {y} H436" stroke="{CYD}" stroke-width="1.5" stroke-dasharray="6 6"/>')
    notes.append((y, "below: pinned, does not scroll"))
    off = y + 14 - 350
    b.append(f'<g transform="translate(0 {off})">{cap_three()}</g>')
    notes.append((y + 54, "Deny \u00b7 open on phone \u00b7 Approve"))
    H = y + 14 + 100 + 24
    # bracket: what is in view when the screen opens
    b.append(f'<path d="M450 {rest0} H460 V{rest1} H450" fill="none" stroke="{CY}" stroke-width="2"/>')
    mid = (rest0 + rest1) / 2
    note_svg = [f'<text x="472" y="{n(mid+5)}" fill="{CY}" font-family="\'Segoe UI\',sans-serif" font-size="14" font-weight="600">in view when opened</text>']
    for ny, txt in notes:
        if rest0 < ny < rest1:                    # keep clear of the bracket label
            ny = ny - 34 if ny < mid else ny + 34
        lines = wrap_lines(txt, 14, 400, W - 472 - 14)
        y0 = ny + 5 - 9 * (len(lines) - 1)
        for i, line in enumerate(lines):
            note_svg.append(f'<text x="472" y="{n(y0+18*i)}" fill="#9aa0a8" font-family="\'Segoe UI\',sans-serif" font-size="14">{esc(line)}</text>')
    body = "\n".join(b + note_svg)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {n(H)}" width="{W}" height="{n(H)}" font-family="{FONT}">\n'
            f'<title>W3 Session messages, thread unrolled</title>\n'
            f'<rect width="{W}" height="{n(H)}" fill="#111"/>\n'
            f'<rect x="0" y="0" width="456" height="{n(H)}" fill="{BG}"/>\n{body}\n</svg>'), H


# ---------- sheet ----------
def sheet(svgs, strip_h):
    with open(os.path.join(OUT, "F3b-stack-harness.svg"), encoding="utf-8") as fh:
        f3b = fh.read()                                     # approved face, read only, for reference
    cards1 = [
        (f3b, "F3b \u00b7 face, approved", "Reference: the interactive face as approved (D21, D23)."),
        (svgs["W1-face-ambient"], "W1 \u00b7 face, ambient", "Same data and positions. Fills become outlines, the ring thins and moves 5 px in, heart rate and battery go dark. Lit pixels: 11.8 % of the screen (limit 15 %)."),
        (svgs["W2-session-list"], "W2 \u00b7 session list", "Opens from the summary line. Alerting rows are filled, the rest outlined. Any row opens that session's messages. Rows sit on a 96 px (48 dp) pitch."),
    ]
    cards2 = [
        (svgs["W3-session-messages"], "W3 \u00b7 session messages", "As it opens: newest message, the open ask, and the pinned bar. The crown scrolls the thread under the title.", ""),
        (svgs["W3-session-messages-strip"], "W3 \u00b7 the thread, unrolled", "Not a screen: the scroll content laid out flat, oldest first, with the pinned bar below the dashed line.", " wide"),
        (svgs["W4-messages-ambient-or-offline"], "W4 \u00b7 messages, offline", "The phone cannot reach the session store, 15 minutes later: the cached copy with its age, dimmed, and only the action that still works.", ""),
    ]
    small = [("F3b", f3b)] + [(k.split("-")[0], svgs[k]) for k in
                              ("W1-face-ambient", "W2-session-list", "W3-session-messages", "W4-messages-ambient-or-offline")]
    h = ["<!doctype html><html><head><meta charset='utf-8'><title>agent-watch W1-W4</title><style>",
         "body{margin:0;background:#0b0b0d;color:#aaa;font-family:'Segoe UI',sans-serif;padding:32px}",
         ".r{display:flex;gap:36px;justify-content:center;align-items:flex-start;margin-bottom:40px}",
         ".c{width:456px}.c.wide{width:700px}.c h2{margin:14px 0 4px;color:#5FD8E6;font-size:22px}",
         ".c p{margin:0;font-size:14px;line-height:1.4}",
         ".s{width:228px;text-align:center;font-size:14px}.s svg{width:228px;height:228px;display:block}",
         "h3{margin:0 0 14px;text-align:center;color:#5FD8E6;font-size:16px;font-weight:600}",
         "</style></head><body>", "<div class='r'>"]
    for svg, title, desc in cards1:
        h.append(f"<div class='c'>{svg}<h2>{title}</h2><p>{desc}</p></div>")
    h.append("</div><div class='r'>")
    for svg, title, desc, cls in cards2:
        h.append(f"<div class='c{cls}'>{svg}<h2>{title}</h2><p>{desc}</p></div>")
    h.append("</div><h3>Half scale: about the size the watch looks on the wrist when this page is viewed at desk distance</h3><div class='r'>")
    for name, svg in small:
        h.append(f"<div class='s'>{svg}{name}</div>")
    h.append("</div></body></html>")
    with open(os.path.join(OUT, "W1-W4.html"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(h))
    width = 64 + 456 + 700 + 456 + 2 * 36
    height = 32 + (456 + 100) + 40 + (strip_h + 100) + 40 + 36 + (228 + 40) + 40 + 32
    return width, int(math.ceil(height))


def lit(png):
    """On-pixel ratio and mean level inside the round screen of a 456x456 render."""
    from PIL import Image
    im = Image.open(png).convert("RGB")
    w, h = im.size
    px = im.load()
    inside = on = 0
    level = 0.0
    r = w / 2
    for yy in range(h):
        for xx in range(w):
            if (xx + 0.5 - r) ** 2 + (yy + 0.5 - r) ** 2 <= (r - 1) ** 2:
                inside += 1
                p = px[xx, yy]
                if max(p) > 16:
                    on += 1
                level += (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255.0
    print(f"{os.path.basename(png)}: on-pixel ratio {100*on/inside:.1f}%  mean level {100*level/inside:.1f}%  ({w}x{h})")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--lit":
        lit(sys.argv[2])
        sys.exit(0)
    if len(sys.argv) == 3 and sys.argv[1] == "--worst":
        with open(sys.argv[2], "w", encoding="utf-8") as fh:
            fh.write(w1_worst())
        sys.exit(0)
    strip, strip_h = w3_strip()
    svgs = {
        "W1-face-ambient": w1(),
        "W2-session-list": w2(),
        "W3-session-messages": w3(),
        "W3-session-messages-strip": strip,
        "W4-messages-ambient-or-offline": w4(),
    }
    for name, svg in svgs.items():
        with open(os.path.join(OUT, name + ".svg"), "w", encoding="utf-8") as fh:
            fh.write(svg)
    w, h = sheet(svgs, strip_h)
    print(f"ok  sheet window {w},{h}  strip height {strip_h:.0f}")
