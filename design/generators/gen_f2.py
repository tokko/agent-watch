import math, os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mockups")
C = 228
BG = "#000"
CY = "#5FD8E6"      # cyan text
CYD = "#2B6C74"     # dim cyan
PK = "#EE76CC"      # pink accent
PKD = "#4A2340"     # dim pink
PL = "#1B0F19"      # plum disc fill
FONT = "'Google Sans','Product Sans','Roboto','Segoe UI',sans-serif"

# Scenario: CL needs_input 4m, CX stalled 12m, AG error, CL working, CX working, AG done
SESS = [
    ("CL", "needs_input", "4m"),
    ("CX", "stalled", "12m"),
    ("AG", "error", "2m"),
    ("CL", "working", ""),
    ("CX", "working", ""),
    ("AG", "done", ""),
]
ALERT = {"needs_input", "stalled", "error"}


def pt(a, r, cx=C, cy=C):
    a = math.radians(a)
    return cx + r * math.sin(a), cy - r * math.cos(a)


def arc(a0, a1, r, cx=C, cy=C):
    x0, y0 = pt(a0, r, cx, cy)
    x1, y1 = pt(a1, r, cx, cy)
    large = 1 if (a1 - a0) > 180 else 0
    return f"M{x0:.1f} {y0:.1f} A{r} {r} 0 {large} 1 {x1:.1f} {y1:.1f}"


def glyph(kind, x, y, s, col=PK):
    if kind == "needs_input":
        return f'<polygon points="{x},{y-s} {x+s},{y} {x},{y+s} {x-s},{y}" fill="{col}"/>'
    if kind == "stalled":
        return (f'<polygon points="{x},{y-s} {x+s*1.15},{y+s*0.85} {x-s*1.15},{y+s*0.85}" '
                f'fill="{col}" stroke="{col}" stroke-width="{s*0.25:.1f}" stroke-linejoin="round"/>')
    if kind == "error":
        d = s * 0.8
        w = s * 0.5
        return (f'<path d="M{x-d} {y-d} L{x+d} {y+d} M{x+d} {y-d} L{x-d} {y+d}" '
                f'stroke="{col}" stroke-width="{w:.1f}" stroke-linecap="round"/>')
    if kind == "working":
        return f'<circle cx="{x}" cy="{y}" r="{s*0.6:.1f}" fill="{CY}"/>'
    if kind == "done":
        return f'<circle cx="{x}" cy="{y}" r="{s*0.55:.1f}" fill="none" stroke="{CYD}" stroke-width="{s*0.3:.1f}"/>'
    return ""


def heart(x, y, s, col=PK):
    return (f'<path d="M{x} {y+s*0.9} C{x-s*1.6} {y-s*0.1} {x-s*0.9} {y-s*1.3} {x} {y-s*0.45} '
            f'C{x+s*0.9} {y-s*1.3} {x+s*1.6} {y-s*0.1} {x} {y+s*0.9}Z" fill="{col}"/>')


def tally(cx, y, size, gap):
    """F1b-fixed hero: count BEFORE glyph, wide inter-pair gaps. Centered on cx."""
    kinds = ["needs_input", "stalled", "error"]
    counts = [sum(1 for s in SESS if s[1] == k) for k in kinds]
    pair_w = size * 1.25
    total = 3 * pair_w + 2 * gap
    x = cx - total / 2
    out = []
    for k, n in zip(kinds, counts):
        out.append(f'<text x="{x:.1f}" y="{y}" fill="{CY}" font-size="{size}" font-weight="700">{n}</text>')
        out.append(glyph(k, x + size * 0.95, y - size * 0.36, size * 0.36))
        x += pair_w + gap
    return "\n".join(out)


def wrap(body, title):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 456 456" width="456" height="456" font-family="{FONT}">
<title>{title}</title>
<defs><clipPath id="face"><circle cx="228" cy="228" r="228"/></clipPath></defs>
<rect width="456" height="456" fill="#111"/>
<g clip-path="url(#face)">
<circle cx="228" cy="228" r="228" fill="{BG}"/>
{body}
</g>
</svg>'''


# ---------- F2 OFFSET: your current face's bones ----------
def f2():
    b = []
    # date disc (upper left)
    b.append(f'<circle cx="118" cy="140" r="42" fill="{PL}"/>')
    b.append(f'<rect x="109" y="104" width="18" height="14" rx="3" fill="none" stroke="{PK}" stroke-width="3"/>')
    b.append(f'<text x="118" y="146" text-anchor="middle" fill="{CY}" font-size="22" font-weight="700">FRI</text>')
    b.append(f'<text x="118" y="166" text-anchor="middle" fill="{CY}" font-size="14" font-weight="700">18 DEC</text>')
    # battery disc (top)
    b.append(f'<circle cx="214" cy="92" r="40" fill="{PL}"/>')
    b.append(f'<text x="214" y="98" text-anchor="middle" fill="{CY}" font-size="24" font-weight="700">84%</text>')
    b.append(f'<rect x="203" y="108" width="20" height="10" rx="2" fill="{PK}"/><rect x="223" y="111" width="3" height="4" fill="{PK}"/>')
    # time pill
    b.append(f'<rect x="34" y="190" width="212" height="82" rx="41" fill="{PL}"/>')
    b.append(f'<text x="140" y="252" text-anchor="middle" fill="{CY}" font-size="64" font-weight="700" letter-spacing="-1">14:37</text>')
    # hero tally under time
    b.append(tally(140, 320, 30, 22))
    # session ring (right, like your 49 ring)
    cx, cy, r = 336, 190, 68
    for i, (mark, st, _) in enumerate(SESS):
        col = PK if st in ALERT else (CY if st == "working" else PKD)
        b.append(f'<path d="{arc(i*60+5, i*60+55, r, cx, cy)}" fill="none" stroke="{col}" stroke-width="14" stroke-linecap="round"/>')
    b.append(f'<text x="{cx}" y="{cy+6}" text-anchor="middle" fill="{CY}" font-size="38" font-weight="700">CL</text>')
    b.append(glyph("needs_input", cx-16, cy+28, 7))
    b.append(f'<text x="{cx-4}" y="{cy+34}" fill="{PK}" font-size="17" font-weight="700">4m</text>')
    # heart-rate ring (lower right)
    hx, hy, hr = 318, 322, 44
    b.append(f'<path d="{arc(220, 500, hr, hx, hy)}" fill="none" stroke="{PK}" stroke-width="10" stroke-linecap="round"/>')
    x0, y0 = pt(220, hr, hx, hy)
    b.append(f'<circle cx="{x0:.1f}" cy="{y0:.1f}" r="7" fill="{CY}"/>')
    b.append(f'<text x="{hx}" y="{hy+8}" text-anchor="middle" fill="{CY}" font-size="28" font-weight="700">72</text>')
    b.append(heart(hx, hy+26, 7))
    # steps disc (lower left)
    b.append(f'<circle cx="150" cy="384" r="36" fill="{PL}"/>')
    b.append(f'<text x="150" y="388" text-anchor="middle" fill="{CY}" font-size="20" font-weight="700">6.2k</text>')
    b.append(f'<ellipse cx="150" cy="402" rx="9" ry="4" fill="{PK}"/>')
    # rim callouts (your WHATSAPP / NONE slots)
    b.append(f'<path id="topArc" d="M46.1 123 A210 210 0 0 1 434.8 191.5" fill="none"/>')
    b.append(f'<text font-size="15" font-weight="700" letter-spacing="1.5"><textPath href="#topArc" startOffset="62%" text-anchor="middle">'
             f'<tspan fill="{PK}">◆ </tspan><tspan fill="{CY}">CL NEEDS YOU</tspan></textPath></text>')
    b.append(f'<path id="botArc" d="M28.8 300.5 A212 212 0 0 0 427.2 300.5" fill="none"/>')
    b.append(f'<text font-size="15" font-weight="700" letter-spacing="1.5"><textPath href="#botArc" startOffset="58%" text-anchor="middle">'
             f'<tspan fill="{PK}">▲ </tspan><tspan fill="{CY}">CX SILENT 12M</tspan></textPath></text>')
    return wrap("\n".join(b), "F2 Offset")


# ---------- F3 STACK: rows under the time ----------
def f3():
    b = []
    # thin rim ring, one segment per session
    for i, (mark, st, _) in enumerate(SESS):
        col = PK if st in ALERT else (CY if st == "working" else PKD)
        b.append(f'<path d="{arc(i*60+4, i*60+56, 220)}" fill="none" stroke="{col}" stroke-width="5" stroke-linecap="round"/>')
    b.append(f'<text x="228" y="74" text-anchor="middle" fill="{PK}" font-size="16" font-weight="700" letter-spacing="2">FRI 18 DEC</text>')
    b.append(f'<text x="228" y="146" text-anchor="middle" fill="{CY}" font-size="72" font-weight="700" letter-spacing="-1">14:37</text>')
    labels = {"needs_input": "NEEDS YOU", "stalled": "SILENT", "error": "ERROR"}
    y = 172
    for mark, st, age in SESS:
        if st not in ALERT:
            continue
        b.append(f'<rect x="52" y="{y}" width="352" height="46" rx="23" fill="{PL}"/>')
        b.append(glyph(st, 80, y+23, 9))
        b.append(f'<text x="102" y="{y+31}" fill="{CY}" font-size="24" font-weight="700">{mark}</text>')
        b.append(f'<text x="146" y="{y+29}" fill="{PK}" font-size="16" font-weight="700" letter-spacing="1">{labels[st]}</text>')
        b.append(f'<text x="384" y="{y+31}" text-anchor="end" fill="{CY}" font-size="20" font-weight="700">{age}</text>')
        y += 54
    # summary of quiet sessions
    b.append(glyph("working", 172, 351, 9))
    b.append(glyph("working", 188, 351, 9))
    b.append(f'<text x="202" y="357" fill="{CYD}" font-size="16" font-weight="700">2 working · 1 done</text>')
    # health + battery
    b.append(heart(178, 392, 8))
    b.append(f'<text x="192" y="402" fill="{CY}" font-size="22" font-weight="700">72</text>')
    b.append(f'<rect x="246" y="386" width="20" height="11" rx="2" fill="{PK}"/><rect x="266" y="389" width="3" height="5" fill="{PK}"/>')
    b.append(f'<text x="274" y="402" fill="{CY}" font-size="22" font-weight="700">84%</text>')
    return wrap("\n".join(b), "F3 Stack")


# ---------- F4 RADIAL: six berths around the rim ----------
def f4():
    b = []
    r = 204
    for i, (mark, st, _) in enumerate(SESS):
        c = i * 60
        if st in ALERT:
            col, tcol = PK, "#1A0414"
        elif st == "working":
            col, tcol = CYD, CY
        else:
            col, tcol = PKD, CYD
        b.append(f'<path d="{arc(c-26, c+26, r)}" fill="none" stroke="{col}" stroke-width="28"/>')
        mx, my = pt(c, r)
        b.append(f'<text x="{mx:.1f}" y="{my+6:.1f}" text-anchor="middle" fill="{tcol}" font-size="17" font-weight="800">{mark}</text>')
        if st in ALERT:
            gx, gy = pt(c, 168)
            b.append(glyph(st, round(gx, 1), round(gy, 1), 8))
    b.append(f'<text x="228" y="156" text-anchor="middle" fill="{PK}" font-size="16" font-weight="700" letter-spacing="2">FRI 18 DEC</text>')
    b.append(f'<text x="228" y="236" text-anchor="middle" fill="{CY}" font-size="76" font-weight="700" letter-spacing="-1">14:37</text>')
    b.append(tally(228, 292, 32, 24))
    b.append(heart(186, 334, 7))
    b.append(f'<text x="198" y="342" fill="{CY}" font-size="19" font-weight="700">72</text>')
    b.append(f'<rect x="240" y="328" width="18" height="10" rx="2" fill="{PK}"/><rect x="258" y="331" width="3" height="4" fill="{PK}"/>')
    b.append(f'<text x="265" y="342" fill="{CY}" font-size="19" font-weight="700">84%</text>')
    return wrap("\n".join(b), "F4 Radial")


faces = {"F2-offset": f2(), "F3-stack": f3(), "F4-radial": f4()}
for name, svg in faces.items():
    with open(os.path.join(OUT, f"{name}.svg"), "w", encoding="utf-8") as fh:
        fh.write(svg)

cards = [
    ("F2-offset", "F2 · Offset", "Your current face's bones: time pill left, session ring where your heart-rate ring sits, rim callouts in your WhatsApp/None slots."),
    ("F3-stack", "F3 · Stack", "Text-first: each alerting session gets its own row with mark, state and age. Thin six-segment rim ring."),
    ("F4-radial", "F4 · Radial", "Symmetric: six berths as thick rim arcs with marks, time and tally centred. Most 'classic watch'."),
]
html = ["<!doctype html><html><head><meta charset='utf-8'><title>agent-watch F2 vs F3 vs F4</title><style>",
        "body{margin:0;background:#0b0b0d;color:#ddd;font-family:'Segoe UI',sans-serif;display:flex;gap:36px;padding:32px;justify-content:center}",
        ".c{width:456px}.c h2{margin:14px 0 4px;color:#5FD8E6;font-size:22px}.c p{margin:0;font-size:14px;line-height:1.4;color:#aaa}",
        "</style></head><body>"]
for name, title, desc in cards:
    html.append(f"<div class='c'>{faces[name]}<h2>{title}</h2><p>{desc}</p></div>")
html.append("<p style='display:none'>Scenario: CL needs you 4m, CX silent 12m, AG error, 2 working, 1 done.</p></body></html>")
with open(os.path.join(OUT, "F2-F3-F4.html"), "w", encoding="utf-8") as fh:
    fh.write("\n".join(html))
print("ok")
