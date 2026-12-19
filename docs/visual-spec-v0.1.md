# Agent Watch: visual spec

Version 0.1, 2026-12-18. Draft for human review. Input: `docs/BRIEF.md`.
Nothing in this spec has been seen on a device or drawn yet. Section 11 lists what is unverified.

This spec owns how things look and read. Behaviour, data and delivery belong to `docs/technical-spec.md`, a parallel draft of the same date; sections 6.3 to 6.6 present its contract and follow it if it changes. Where the two drafts differ, see section 13. Nothing here needs more than WFF v4.

## 0. Conventions and vocabulary

| Item | Convention |
|---|---|
| Face units | px in a 456-unit master canvas (45 mm is 1:1). 41 mm = master x 408/456 (0.8947), shown rounded. One layout, scaled by the renderer (S7). |
| Companion units | dp. |
| Origin | Top-left of the bounding square. Centre C = (228, 228) master, (204, 204) on 41 mm. |
| Angles | Clock degrees: 0° = 12 o'clock, clockwise (same as WFF `Arc`, S17). |
| Evidence tags | DOC = stated by a cited source. CALC = computed for this spec (method in section 11). SPIKE = documented pieces whose combination needs an on-device proof. UNVERIFIED = no source found. |
| Sources | S1 to S39 in section 12, all accessed 2026-12-18. |

Session states (ids exactly as in the brief; display strings are fixed):

| State id | Class | Face label | Companion label | Code |
|---|---|---|---|---|
| `needs_input` | ATTENTION | NEEDS INPUT | Needs input | 6 |
| `stalled` | ATTENTION | STALLED | Stalled | 5 |
| `error` | ATTENTION | ERROR | Error | 4 |
| `done` | NOTICE | DONE | Done | 3 |
| `working` | CLEAR | WORKING | Working | 2 |
| `idle` | CLEAR | IDLE | Idle | 1 |

Code doubles as urgency rank: higher is more urgent.

Face conditions (not session states, never reported as one):

| Condition | Face label | Code | Meaning |
|---|---|---|---|
| no sessions | NO SESSIONS | 0 | Fresh data, zero sessions. |
| no link | NO LINK | 7 | The snapshot is past its expiry, the companion reports the link down, or no data source is bound. |

Harness ids and monograms: `codex` = CX, `claude` = CL, `antigravity` = AG.

## 1. Design intent and the one glance

Concept: quiet rim, loud exception. Calm is thin, cool and small. Needing the human is thick, warm, large and has its own shape.

Rules:

1. The face answers one question first: "is anything stalled or waiting on me?" Large warm glyph under the time = yes. Small cool or grey hero = no.
2. Time budget: yes/no in under 1 s at 65 cm (arm's length). Kind and count in the same fixation. Label, harness and age are a second look at wrist distance (35 cm).
3. No state is encoded by hue alone. Every state has at least two non-hue signatures on every surface (table 2.9).
4. Warm hues (yellow, orange, vermilion) belong to the ATTENTION class only. Nothing else uses them, including low battery.
5. Size means "how much this needs you": ATTENTION large, NOTICE medium, CLEAR small.
6. Position is stable. The time never moves or restyles with agent data. The hero is always directly under the time. The ring always fills clockwise from 12 o'clock in urgency order.
7. Fail visible. When data is not fresh the face says NO LINK. It never shows a last-known state as current, and calm is never a default.
8. The face is a status board, not an alarm. Alerts ride notifications and haptics (section 6), because complication refresh is not guaranteed to be fast (S25).
9. Sunlight washes out saturation first. Glance elements therefore rely on luminance contrast (6:1 or more on black, table 2.7), size and shape. The panel peaks at 2000 nits (S2).

Glance map:

| Look | Question | Element | Channels |
|---|---|---|---|
| Under 1 s, 65 cm | Does anything need me? | Hero glyph, thick rim segments | size, shape, warm hue, thickness, position |
| Same fixation | What kind, how many? | Glyph shape, count numeral | shape, numeral |
| Second look, 35 cm | Which harness, for how long? | Label, meta line | text |
| Second look | How is the whole fleet? | Ring | thickness, texture, hue, order |

Legibility (CALC, 320 ppi assumed, see U2):

| Element | 45 mm px / mm | 41 mm px / mm | Visual angle 45 / 41 mm | Target |
|---|---|---|---|---|
| Time digit height | 70 / 5.56 | 63 / 4.98 | 29.4 / 26.3 arcmin at 65 cm | 20 or more at 65 cm |
| Hero glyph, ATTENTION | 64 / 5.08 | 57 / 4.55 | 26.9 / 24.0 arcmin at 65 cm | 20 or more at 65 cm |
| Hero count digit height, ATTENTION | 54 / 4.29 | 48 / 3.84 | 22.7 / 20.3 arcmin at 65 cm | 20 or more at 65 cm |
| Attention rim bar (thickness x length) | 18 x 173 | 16 x 155 | 7.6 x 73 / 6.8 x 65 arcmin at 65 cm | reads as a bar, not text |
| Hero label cap height | 23 / 1.85 | 21 / 1.66 | 18.2 / 16.3 arcmin at 35 cm | 16 or more at 35 cm |
| Meta, date, utility text | 17 to 19 | 16 to 17 | 12.2 to 14.8 arcmin at 35 cm | platform minimum for non-essential text (S22), not glance content |

## 2. Watch face layout

### 2.1 Platform constraints that shape the layout

| Fact | Value | Tag | Source |
|---|---|---|---|
| Display | 408 x 408 px (41 mm), 456 x 456 px (45 mm), round LTPO AMOLED, 1 to 2000 nits, 1 to 60 Hz. The brief's 384 for 41 mm is not supported by the source found. | DOC, single source for px | S1, S2 |
| OS | Wear OS 7.1 (Android 17, API 37) rolling out to Pixel Watch 3 | DOC | S3, S4 |
| Face technology | Watch Face Format is mandatory. WFF v5 on Wear OS 7, v4 on Wear OS 6. | DOC | S5, S6 |
| Packaging | Face is resource-only (no code) and ships separately from the companion app. | DOC | S7 |
| Canvas | Virtual units scaled to the device. Per-size layouts are optional. | DOC | S7 |
| Slots | At most 8 complication slots. The bounding area crops content and is the tap region. | DOC | S8, S9 |
| Live data | `COMPLICATION.*` values exist only inside a `Complication` element. | DOC | S10 |
| Native data | Time, date, 12/24 h, battery, steps, heart rate need no slot. | DOC | S12 |
| Shapes | Line, Arc, Rectangle, Ellipse, RoundRectangle only. No free paths. | DOC | S17 |
| Ambient budget | Average lit value 15% or less, sampled about every 10 minutes. Memory 10 MB ambient, 100 MB interactive. | DOC | S22 |
| Burn-in | Keep critical content 10 px or more from the edge, avoid solid white. System shifts content (stated for apps). | DOC for apps, UNVERIFIED for WFF faces | S24 |
| Refresh | Scheduled period 300 s or more. Push no more often than once per 5 minutes on average. Slower in ambient. | DOC | S25 |
| System overlay | Ongoing-activity icon at the bottom of the face. | DOC | S27 |
| Top overlay | Status icons at the top of the face. | UNVERIFIED | none |

### 2.2 Canvas and safe zones

| Zone | 45 mm (456) | 41 mm (408) | Rule |
|---|---|---|---|
| Screen | circle r 228 | circle r 204 | Black field (S23). |
| Rim margin | r above 216 | r above 193 | No ink. 12 px / 10.7 px to the edge, for burn-in shift (S24). |
| Ring band | r 198 to 216 | r 177 to 193 | Berths only. |
| Echo track | r 191 to 193 | r 171 to 173 | Overflow marker only. |
| Content circle | r 188 or less | r 168 or less | All text and glyphs. |
| Top keep-out | x 180 to 276, y 12 to 72 | x 161 to 247, y 11 to 64 | Nothing of ours. System status area (UNVERIFIED). |
| Bottom keep-out | x 180 to 276, y 392 to 444 | x 161 to 247, y 351 to 397 | Nothing of ours. Ongoing-activity icon (S27). |
| Ring gaps | 346° to 14° and 166° to 194° | same | No berth ink. Chord 100 px / 90 px at the centreline. |

### 2.3 Element geometry

All text is horizontally centred on C unless an x anchor is given. cy = vertical centre of the cap height.

| Element | 45 mm (456) | 41 mm (408) | Content |
|---|---|---|---|
| Date | cy 96, 26 px, box 156 x 19 max | cy 86, 23 px | "Fri 18 Dec" (weekday, day, month, system locale) |
| Time | cy 160, 96 px, box 288 x 70 (x 84 to 372, y 125 to 195) | cy 143, 86 px, box 258 x 63 | HH:MM, honours 12/24 h, no seconds, static colon, no AM/PM |
| Hero line A | cy 254 | cy 227 | Glyph plus count, see 2.5 |
| Hero line B | cy 308, 32 px, box 211 x 23 max | cy 276, 29 px | State label, 11 characters max |
| Hero line C | cy 338, 24 px, box 115 x 18 max | cy 302, 21 px | Meta, 8 characters max |
| Utility row | cy 370, 24 px, icons 18 px. Battery group right-aligned to x 218. Health group left-aligned to x 238. | cy 331, 21 px, icons 16 px. x 195 and x 213. | "82%" and "6412" |
| Hero tap box | x 108, y 214, 240 x 140 | x 97, y 191, 215 x 125 | Covers lines A to C. 120 x 70 dp / 107 x 63 dp at an assumed 2.0 density. |

Checks (CALC): worst-case strings clear the content circle by 7 px or more on both sizes (tightest: utility row with "100%" and "12345"). Vertical gaps between neighbouring elements are 9 px or more at 45 mm and 8 px or more at 41 mm. The hero tap box stays inside r 174 / r 156.

### 2.4 Fleet ring

Six fixed berths on one circle: centreline r 207 (45 mm), r 185 (41 mm). Each berth spans 48°, with 4° between neighbours. Length 173 px / 155 px.

| Berth | Start | End | Clock position |
|---|---|---|---|
| B1 | 14° | 62° | 12:30 to 2 |
| B2 | 66° | 114° | 2 to 4 |
| B3 | 118° | 166° | 4 to 5:30 |
| B4 | 194° | 242° | 6:30 to 8 |
| B5 | 246° | 294° | 8 to 10 |
| B6 | 298° | 346° | 10 to 11:30 |

Berth style per state. All strokes are centred on the centreline with butt caps. Dash lengths are measured along the centreline and restart at each berth start.

| State | Thickness 45 / 41 mm | Texture | Dash on / off, 45 mm px | Dash on / off, 41 mm px | Colour |
|---|---|---|---|---|---|
| `needs_input` | 18 / 16 | 1 solid piece | none | none | `state.needs_input` |
| `stalled` | 18 / 16 | 3 long pieces (12° on, 6° off) | 43.4 / 21.7 | 38.8 / 19.4 | `state.stalled` |
| `error` | 18 / 16 | 6 short blocks (4° on, 4.8° off) | 14.5 / 17.3 | 12.9 / 15.5 | `state.error` |
| `done` | 10 / 9 | solid | none | none | `state.done` |
| `working` | 6 / 5 | solid, plus bead (section 7) | none | none | `state.working` at 70% alpha, bead at 100% |
| `idle` | 3 / 3 | solid | none | none | `state.idle` |
| empty berth | not drawn | | | | |
| no link, last state ATTENTION | two 3 px rails at the band edges | 8 short dashes (3° on, 3° off) | 10.8 / 10.8 | 9.7 / 9.7 | `link.lost` |
| no link, last state NOTICE or CLEAR | one 3 px arc on the centreline | 8 short dashes (3° on, 3° off) | 10.8 / 10.8 | 9.7 / 9.7 | `link.lost` |

Rules:

1. Pieces per berth is the texture code: 1 = needs input, 3 = stalled, 6 = error. It holds in interactive and ambient.
2. No link drains hue and certainty but keeps the thickness class: a ghost of the last snapshot.
3. Overflow marker: a 2 px arc in `ink.secondary` on the echo track, spanning B6 (298° to 346°).
4. The ring has no labels. It is a sorted picture of the fleet, not a map of sessions.

### 2.5 Hero block

Line A is a glyph box plus a left-aligned count at fixed anchors (a one-cell count is centred on C; a two-cell count grows to the right).

| Form | When | Glyph box 45 mm | Count 45 mm | Glyph box 41 mm | Count 41 mm |
|---|---|---|---|---|---|
| ATTENTION | top state is `needs_input`, `stalled` or `error` | 64 px, x 168 to 232, y 222 to 286 | 74 px Bold, left x 244 | 57 px, x 150 to 208 | 66 px, left x 218 |
| NOTICE | top state is `done`, or no link after live sessions | 44 px, x 184 to 228, y 232 to 276 | 52 px Medium, left x 240 | 39 px, x 165 to 204 | 47 px, left x 215 |
| CLEAR | top state is `working` or `idle`, or no link after an idle or empty fleet | 24 px, x 199 to 223, y 242 to 266 | 36 px Regular, left x 235 | 21 px, x 178 to 200 | 32 px, left x 210 |

Content per top state:

| Top state or condition | Glyph | Count | Line B | Line C | Glyph and count colour | Line B colour |
|---|---|---|---|---|---|---|
| `needs_input` | diamond | sessions in `needs_input` | NEEDS INPUT | harness and age of the longest-waiting one, "CL · 4m" | `state.needs_input` | `ink.primary`, Bold |
| `stalled` | triangle | sessions in `stalled` | STALLED | harness and silence, "CL · 14m" | `state.stalled` | `ink.primary`, Bold |
| `error` | cross | sessions in `error` | ERROR | harness and age, "AG · 6m" | `state.error` | `ink.primary`, Bold |
| `done` | check | sessions in `done` | DONE | harness and age, "CX · 2m" | `state.done` | `ink.secondary`, Bold |
| `working` | disc | sessions in `working` | WORKING | empty | glyph `state.working`, count `ink.secondary` | `ink.secondary`, Regular |
| `idle` | ring | sessions in `idle` | IDLE | empty | `state.idle` | `ink.secondary`, Regular |
| no sessions | none | none | NO SESSIONS | empty | | `ink.tertiary`, Regular |
| no link, last snapshot had a session above `idle` | slashed ring | none | NO LINK | "last 12m" (age of the last good snapshot) | `link.lost` | `ink.primary`, Bold |
| no link, last snapshot had only `idle` sessions or none | slashed ring | none | NO LINK | "last 12m" | `ink.tertiary` | `ink.tertiary`, Regular |

Rules:

1. The hero is the head of the urgency queue. The ring is the whole queue.
2. The count covers all sessions in the hero's state, including sessions hidden by overflow. Display cap: "9+".
3. Age: `needs_input`, `error`, `done` count from entering the state. `stalled` counts from the last event (silence); if the watch is not given that time, from entering the state. Format: "now", "4m" to "59m", "1h" to "23h", ">1d".
4. Line C never shows a session title. Titles appear only in companion surfaces.
5. No link has two loudness levels so that a switched-off PC does not shout all weekend: medium when live sessions were lost from view, small and grey when nothing was running.

### 2.6 Type scale

Face font: JetBrains Mono NL (OFL-1.1, static weights Thin to ExtraBold, no ligatures, S33). Every glyph advances 0.6 em, so widths are exact. Letter spacing 0. Bundled in the face; fallback is the device font (S19).

| Role | Weight | 45 mm px | 41 mm px | Colour | Ambient |
|---|---|---|---|---|---|
| `time` | Medium 500 | 96 | 86 | `ink.primary` | Light 300, `amb.ink` |
| `date` | Regular 400 | 26 | 23 | `ink.secondary` | `amb.dim` |
| `hero.count` ATTENTION | Bold 700 | 74 | 66 | state token | Light 300, state token at 80% |
| `hero.count` NOTICE | Medium 500 | 52 | 47 | `state.done` | Light 300, `amb.dim` |
| `hero.count` CLEAR | Regular 400 | 36 | 32 | `ink.secondary` | Light 300, `amb.dim` |
| `hero.label` | Bold 700 (CLEAR: Regular 400) | 32 | 29 | see 2.5 | Regular 400, `amb.ink` (ATTENTION, no link) or `amb.dim` |
| `hero.meta` | Regular 400 | 24 | 21 | `ink.secondary` | hidden |
| `util` | Regular 400 | 24 | 21 | `ink.tertiary` | hidden |

Companion surfaces use the Wear Material 3 type roles as shipped (system font). Tile and notification text is system-rendered; no custom font there.

### 2.7 Colour system

Base tokens:

| Token | Hex | Contrast on black | Use |
|---|---|---|---|
| `bg` | #000000 | | Face, Tile and app background (S22, S23) |
| `ink.primary` | #FFFFFF | 21.0 | Time, ATTENTION label |
| `ink.secondary` | #C4C7C5 | 12.3 | Date, meta, calm labels, echo arc |
| `ink.tertiary` | #8E918F | 6.6 | Utility row, zero counts |
| `amb.ink` | #D0D0D0 | | Ambient time and label |
| `amb.dim` | #8C8C8C | 6.2 | Ambient date, calm hero, echo |
| `on.state` | #000000 | | Text and glyphs on a filled state container |

State tokens (fixed, never user-themeable):

| Token | Hex | Contrast on black | L* | Family | 20% tint for rows |
|---|---|---|---|---|---|
| `state.needs_input` | #FFDD1A | 15.6 | 88 | warm (yellow) | #332C05 |
| `state.stalled` | #FF9A1F | 9.9 | 73 | warm (orange) | #331F06 |
| `state.error` | #FF4F38 | 6.4 | 59 | warm (vermilion) | #33100B |
| `state.done` | #2DD4BF | 11.3 | 77 | cool (teal) | none |
| `state.working` | #6AA8FF | 8.7 | 68 | cool (blue) | none |
| `state.idle` | #8E918F | 6.6 | 60 | neutral | none |
| `link.lost` | #C4C7C5 | 12.3 | | neutral, always dashed | none |

Harness tokens (companion chips only: monogram text colour on a neutral chip; never a fill, never on the face):

| Token | Hex | Monogram |
|---|---|---|
| `harness.codex` | #E6E6E6 | CX |
| `harness.claude` | #E3B8A0 | CL |
| `harness.antigravity` | #B9C6FF | AG |

Colour rules:

1. Harness identity is the monogram. The tint is garnish and converges under colour-vision deficiency by design.
2. On the face the monogram is drawn in `ink.secondary`.
3. Every state token passes 4.5:1 on black (S35), so each may carry text.
4. Colour-vision check (CALC, simulated protanopia and deuteranopia): all three warm tokens stay on the yellow side (b* +37 or more) and all three calm tokens stay neutral or blue (b* +5 or less). Smallest difference between any ATTENTION and any calm token: ΔE 79 normal, 38 protan, 56 deutan, 34 tritan.
5. Weakest pairs, which is why hue is never alone (all under deuteranopia): `done` vs `idle` (ΔE 16), `needs_input` vs `stalled` (ΔE 17), `stalled` vs `error` (ΔE 20). Thickness, texture and glyph separate them.
6. Lightness does not follow urgency (`error` is the darkest token, `done` is lighter than `stalled`). A greyscale reading must work from thickness, texture and glyph alone. Frame F12 tests this.
7. No user colour themes in version 1. WFF colour configurations exist (S36), but state hues must stay fixed.

### 2.8 Glyph set

Images, because WFF has no free paths (S17). White on transparent, tinted by the face (S18). Master size 128 px, used at 64, 44 and 24 px. Each needs a filled variant and a 3 px outline variant (ambient).

| Glyph | Shape | Detail |
|---|---|---|
| `g.needs_input` | Diamond (square rotated 45°), tip to tip fills the box | "?" knocked out at 44 px and larger, plain below |
| `g.stalled` | Triangle, point up | "!" knocked out at 44 px and larger, plain below |
| `g.error` | Diagonal cross, two round-ended bars | No enclosure |
| `g.done` | Check mark, round ends | No enclosure |
| `g.working` | Filled disc | |
| `g.idle` | Open ring | |
| `g.no_link` | Open ring with a diagonal slash | |
| `g.battery`, `g.battery_low`, `g.steps`, `g.heart` | 18 px line icons | Low battery swaps the icon and raises the text to `ink.primary`. It never turns warm. |

### 2.9 State encoding matrix

| State | Class | Ring thickness | Ring texture | Glyph | Hero scale | Motion (interactive) | Ring position | Hue |
|---|---|---|---|---|---|---|---|---|
| `needs_input` | ATTENTION | thick | 1 solid piece | diamond | large | hero glyph pulses | first | yellow |
| `stalled` | ATTENTION | thick | 3 long pieces | triangle | large | none, frozen by rule | after `needs_input` | orange |
| `error` | ATTENTION | thick | 6 short blocks | cross | large | none | after `stalled` | vermilion |
| `done` | NOTICE | medium | solid | check | medium | none | after ATTENTION | teal |
| `working` | CLEAR | thin | solid | disc | small | stepping bead | after `done` | blue |
| `idle` | CLEAR | hairline | solid | ring | small | none | last | grey |
| no link | condition | rails or thin | 8 short dashes | slashed ring | medium or small (2.5) | none | all berths | light grey |

## 3. N sessions, ordering, overflow

Ordering (computed by the companion, identical on every surface):

1. By urgency: `needs_input`, `stalled`, `error`, `done`, `working`, `idle`.
2. Within a state: longest in that state first.
3. Final tie-break: session id, so the order is stable.

| Sessions | Ring | Hero |
|---|---|---|
| 0 | No ring at all | NO SESSIONS, no glyph, no count |
| 1 | B1 only | Form of that state, count 1 |
| 3 | B1 to B3 (right half). B4 to B6 not drawn. | Head of the queue |
| 6 | B1 to B6, one session each | Head of the queue |
| 7 or more (10+ included) | B1 to B5 = the five most urgent. B6 = all remaining sessions, drawn in the state of the most urgent hidden one, plus the echo arc. | Count still covers every session in the hero's state, capped at "9+" |

Rules:

1. An ATTENTION session can only be hidden when B1 to B5 are already ATTENTION. B6 then also draws ATTENTION and the hero count includes it.
2. Berths never slide or animate when the order changes. The swap is instant.
3. The face prints one total only: the hero count. The Tile strip gives the three ATTENTION totals; the list shows every session.

## 4. Ambient / always-on

Assumed cadence: about one refresh per minute (stated for apps in S24, not found for WFF faces).

| Element | Ambient treatment |
|---|---|
| Time | Same position and size, Light 300, `amb.ink` |
| Date | Same position, `amb.dim` |
| ATTENTION berths | Two 2 px rails at the band edges (r 215 and r 199 at 45 mm), same pieces per berth as interactive, state token at 80% alpha |
| NOTICE and CLEAR berths | One 2 px arc on the centreline, state token at 60% alpha, no bead |
| No-link berths | Same ghost shapes at 2 px, `amb.dim` |
| Echo arc | 2 px, `amb.dim` |
| Hero glyph | Outline variant (3 px stroke), state token at 80% alpha |
| Hero count and label | See 2.6 |
| Hero meta, utility row | Hidden |
| Motion | None |

Pixel-on budget (CALC, in-memory raster with a proxy font, see U17):

| Frame | Mean lit value, spec tones | Mean if every lit pixel were white | Lit area | Platform limit (S22) |
|---|---|---|---|---|
| Worst case, 45 mm: 08:08, six ATTENTION berths, echo, hero "9+" NEEDS INPUT | 6.4% | 8.1% | 10.6% | 15% |
| Worst case, 41 mm, same content | 6.4% | 8.1% | 11.0% | 15% |
| Typical clear, 45 mm: 10:42, three calm berths, hero "3" WORKING | 3.1% | 4.4% | 5.5% | 15% |

Rules:

1. Self-imposed budget: 12% lit area or less in every ambient frame. Re-measure on the mockup PNG (frame F11) and on a device screenshot.
2. No filled shape larger than a text stroke in ambient. No solid white. Outlines only (S24).
3. Elements keep their interactive positions (S24).
4. Burn-in: all ink stays 10 px or more from the edge on both sizes. Do not self-shift in version 1.
5. Fallback if the system does not shift WFF faces (UNVERIFIED): shift the whole face group through a 4-step orbit of 3 px, one step per minute.
6. Stale data: the no-link condition applies in ambient exactly as in interactive.

## 5. Interaction on the face

| Target | Region | Action |
|---|---|---|
| Hero | Hero tap box (2.3), 120 x 70 dp or 107 x 63 dp | Hero count is 1: open that session's detail. Otherwise: open the session list. No link and no sessions: open the list (it shows the banner or empty state). |
| Ring | none | Display only. An 18 px band cannot give a 48 dp target (S22). |
| Time, date, utility row | none | Not tappable. |

Rules:

1. One tap target on the face. Few and large beats many and small.
2. The face cannot draw a pressed state. The screen change is the feedback.
3. If no data source is bound, the hero zone renders the no-link form and the tap opens the companion via a static launch target (S20).
4. Tiles, notifications and the face picker stay on their system gestures. The design adds no gestures.

## 6. Companion surfaces

Neutral colours come from the default Wear Material 3 dark scheme. State tokens are used as specified here and are never themed. Backgrounds are black (S22).

### 6.1 Overview Tile (full-screen Tile, S28)

The face shows the shape of the fleet. The Tile answers the next question: which sessions.

| Slot | Content |
|---|---|
| Title | Attention strip: three fixed glyph-count pairs for `needs_input`, `stalled`, `error`. Glyph 16 dp. Count above 0 in the state token, count 0 in `ink.tertiary`. Shown only at 225 dp width or more (S28), so on 45 mm only if U2 holds. |
| Main | Two session rows: the two most urgent sessions (section 3). Row height 48 dp. State glyph 20 dp in its state token, session title (one line, ellipsis), age right-aligned. ATTENTION rows use the 20% tint (2.7), others a neutral surface. |
| Bottom | Edge button "All 12" (total session count). |

Rules:

1. A session row opens that session's detail. The edge button opens the list. The strip is not a target.
2. One session: one row. No sessions: "No sessions", no rows.
3. No link: rows are replaced by "No link" and "Last update 10:30". The edge button stays.
4. No action chips on the Tile. Replies start from the detail screen or the notification, where there is room for 48 dp targets (S22).
5. Freshness: push on change, plus a validity window on the timeline entry so the Tile flips to its no-link layout by itself (S28).
6. A preview image is required (S22).

### 6.2 Session list (app screen, S32)

| Part | Spec |
|---|---|
| Structure | Scrolling list with the system time at the top. Crown scroll. |
| Header | "3 need you" when ATTENTION is above 0, else "All clear". |
| No-link banner | First item when the link is down: dashed outline in `link.lost`, "No link · last update 12m ago". Rows below keep their last state, drawn at 60% alpha. |
| Row | Height 52 dp or more. Leading state glyph 24 dp in its state token. Line 1: session title, one line, ellipsis. Line 2: monogram in its harness tint, state label, age: "CL · Needs input · 4m". |
| Row container | ATTENTION: 20% tint of the state token (2.7). Others: neutral surface. |
| Order | Section 3. No section headers, no filters, no swipe actions. |
| Tap | Opens the session detail. |
| Empty | "No sessions". |
| Footer | Only if the technical draft's hold-while-away behaviour is approved: one toggle button "Away", 52 dp, neutral, with its on/off state in text. |

### 6.3 Session detail (app screen)

Common top block: state glyph 32 dp, state label and age in the state token, session title (two lines max), harness chip (monogram plus "Codex", "Claude" or "Antigravity").

| State | Body |
|---|---|
| `needs_input` | The ask text in full, scrollable. A suspected approval reads "May need approval" in place of the state label. |
| `stalled` | "No activity for 14m" plus the last message |
| `error` | Error summary |
| `done` | Last message. A "bg" tag follows the state label while background tasks still run. |
| `working` | Last message |
| `idle` | "Idle since 10:12" |

Actions follow the session's reply capabilities (technical spec 4.1). The watch never offers an action the relay says cannot work.

| Capability | Control on the detail screen |
|---|---|
| `approve`, `deny` | Two buttons side by side under the body, 52 dp high: "Approve" (filled, `ink.primary` container, `on.state` text) and "Deny" (outlined). Neutral on purpose: no green or red. |
| `choice` or `text` | Edge button "Reply", opens the reply screen (6.4) |
| `open` only | Edge button "Open on phone" |
| `open` with others | "Open on phone" as an outlined button at the end of the list |

Rule: after a reply is sent and the state is unchanged, show its status under the body: "Sent 10:43 · waiting for agent" or "Queued 10:43". The watch never invents a state change.

### 6.4 Reply screen (app screen)

| Order | Element | Shown for capability | Spec |
|---|---|---|---|
| 1 | Context | always | The ask text or last message, two lines, `ink.secondary` |
| 2 | Options | `choice` | One full-width button per option label of the ask, 52 dp, four at most |
| 3 | Quick texts | `text` | "Yes", "No", "Continue" as full-width buttons, 52 dp |
| 4 | Input row | `text` | Two icon buttons side by side, 56 dp or more: Voice, Keyboard. Both hand off to system input (S30). |
| 5 | Open on phone | `open` | Outlined button with a phone icon. Opens the session on the phone and shows the system confirmation (S29, S32). |

Sub-states (result names from the technical spec 4.5):

| Sub-state | Spec |
|---|---|
| Confirm (after voice or keyboard) | Transcript as body text. Edge button "Send". Secondary "Redo". |
| Sending (every reply, including Approve and Deny) | "Sending" plus the reply text, a 3 s countdown ring around a Cancel button. Nothing leaves the watch before the countdown ends. |
| Delivered | System success confirmation, then back to the detail. |
| Queued | "Queued. Sends when the agent can take it." Neutral, no success tick. Back to the detail. |
| Failed | System failure confirmation, draft kept, "Retry" and "Open on phone". |
| Expired | "Too late: the agent moved on." Back to the detail. |

### 6.5 Notifications (S29)

Version 1 posts on the phone and bridges to the watch (technical spec 5.6). One notification per session, updated in place, cancelled when the session leaves the state that raised it. No full-screen intents (unsupported on Wear OS, S29).

| Alert | Style | Title | Text | Actions (set by the technical spec, shown only when the capability exists) | Importance |
|---|---|---|---|---|---|
| `needs_input` | Messaging | sender "CL · api-refactor" | The ask text | Approve, Deny, Reply (voice, keyboard, options via remote input, S30) | High |
| `stalled` | Big text | "Stalled · db-migration" | "No activity for 14m. Last: running integration tests" | Snooze 30 min | High |
| `error` | Big text | "Error · landing-page" | Error summary | none | High |
| `done` | Big text | "Done · auth-tests" | Last message | Reply | Default |

Rules:

1. The small icon is the state glyph. The accent colour is the state token.
2. Tapping a bridged notification opens the session on the phone (S29). The watch route to the same session is the hero tap or the Tile.
3. No notification for `working`, `idle` or no link.
4. If alerts move to watch-local, tapping opens the session detail on the watch and an explicit "Open on phone" action is added (S29).

### 6.6 Haptics (S31)

Distinguishable by rhythm alone, because amplitude control may be absent.

| Alert | Rhythm | Pattern, ms (start delay, then on / off) | Total | Amplitude if controllable |
|---|---|---|---|---|
| `needs_input` | short, short | 0, 70, 110, 70 | 250 | 100% |
| `stalled` | long, long | 0, 250, 200, 250 | 700 | 100% |
| `error` | three medium | 0, 150, 100, 150, 100, 150 | 650 | 100% |
| `done` | one short | 0, 50 | 50 | 40% |

Rules:

1. One pattern per delivered alert. How often alerts repeat is the relay's decision (technical spec 3.4).
2. None for `working`, `idle`, no link, or updates within the same state.
3. Silent under Do Not Disturb and Bedtime.
4. In-app send results use the system confirm and reject haptics.
5. These patterns need watch-local alerts. With bridged version 1 notifications the watch plays its own default pattern (U11). See decision 9 in section 10.

## 7. Motion

| Id | What | Where and when | Spec | Why |
|---|---|---|---|---|
| M1 | Wake resolve | Ambient to interactive | Outline becomes fill, Light becomes Medium by cross-fade. ATTENTION elements switch at the start of the transition, everything else in the second half. | Confirms the wake and leads the eye to what needs the human. |
| M2 | Beckon pulse | Hero glyph, only when the top state is `needs_input` | Alpha 100% to 60% and back, 2 s period, ease in and out, 15 fps | The only state where the human is the blocker gets the only looping motion in the hero. |
| M3 | Working bead | Each `working` berth, only when the hero form is CLEAR or NOTICE | A 12° segment at 100% alpha that steps through 4 positions along the berth, one step per second, no easing | Liveness: the snapshot is fresh and the agent last reported working. |

Never animates: time digits and colon, date, utility row, counts, labels, `stalled` (frozen by definition), `error`, `done`, `idle`, no link, berth order changes, anything in ambient.

Rules:

1. M3 stops whenever any ATTENTION session exists, so nothing competes with the hero.
2. M2 and M3 stop when the snapshot expires. Motion is never shown over stale data.
3. M3 is clock-driven. It means "last report said working and the snapshot has not expired", not proof of activity. Rule 7 in section 1 bounds how wrong it can be.
4. Every state is fully readable with motion off. A "Motion" on/off face setting disables M2 and M3 (S36).

## 8. Realizability: WFF vs companion

### 8.1 What the face needs from the companion

| Field | Values | Drives | Suggested carriage (SPIKE) |
|---|---|---|---|
| Berth code x 6 | 0 to 6 | Ring styles | Octal digits 0 to 5 of one ranged value |
| Hero code | 0 to 7 | Hero form, glyph, label; 7 switches the ring to ghost styles | Octal digit 6 |
| Flags | bit 0 = overflow | Echo arc | Octal digit 7. The value stays below 16,777,216, the largest range a 32-bit float holds exactly (values are floats, S26). |
| Count text | "1" to "9", "9+" | Hero count | Complication text (7 characters max, S26) |
| Harness monogram | CX, CL, AG | Hero meta | Complication title |
| Since minute | 0 to 1439 | Hero age, computed on the face | Ranged min or max offset, or time-dependent text |
| Expiry minute | 0 to 1439 | No-link condition. Expiry is 12 minutes after the last sync (technical spec 5.5). | Same, or timeline validity (S25) |

Constraint on any carriage: a ranged value must lie between its min and max (S26). The encoding is the architecture spec's call; this table only fixes what the face must be able to read.

Two slots carry this, both fed the same snapshot so each is self-consistent:

| Slot | Type | Bounds 45 mm | Bounds 41 mm | Tap | Customizable |
|---|---|---|---|---|---|
| HERO | Ranged value | Box x 108, y 214, 240 x 140 | Box x 97, y 191, 215 x 125 | Yes | No |
| RING | Ranged value | Arc band r 184 to 220, 14° to 346° clockwise | Arc band r 165 to 197 | No | No |

Six of the eight slots (S8) stay unused in version 1.

### 8.2 Element by element

| Element | Realized by | Tag | Fallback |
|---|---|---|---|
| Time, 12/24 h | WFF native | DOC S12, S19 | none needed |
| Date | WFF native date sources | DOC S12 | none needed |
| Battery percent, low flag | WFF native | DOC S12 | Spare slot with the system battery source (S11) |
| Steps | WFF native | DOC S12; SPIKE (forum reports of the tag failing on Pixel Watch, S37) | Spare slot with the system step source (S11) |
| Heart rate option | WFF native, "Float or String, depending on the device" | DOC S12; SPIKE (S37) | Spare slot with the system heart-rate source |
| Custom font | Font file bundled in the face | DOC S19; weight selection SPIKE | Device font |
| Any agent data on the face | Complication slots fed by a data source in the separate companion Wear app. The face has no code and no network. | DOC S7, S8, S10, S11, S25 | none: this is the only path |
| Berth shapes, thickness, dashes | Arc with stroke thickness, dash intervals, butt cap | DOC S17 | none needed |
| Berth style chosen by state | Condition on the slot's ranged value, digits split with floor and modulo | DOC pieces S10, S13, S14; SPIKE for the decode and numeric exactness | 8.3 levels L1, L2 |
| Hero glyph | Bundled image, tinted, chosen by Condition | DOC S18, S14 | Image supplied by the data source with its ambient variant (S10) |
| Hero count, monogram | Text template bound to complication text and title | DOC S10 | none needed |
| Hero label | Static strings chosen by Condition | DOC S14 | none needed |
| Hero age | Face arithmetic on the since-minute and the clock | SPIKE (mixing time and complication sources is not shown in the docs) | "as of 10:38" text from the data source; last resort: no age on the face |
| No-link expiry | Face arithmetic on the expiry-minute, or timeline validity | SPIKE; renderer support for timelines UNVERIFIED | Companion pushes hero code 7 when it sees the loss (cannot cover a dead companion), plus "as of 10:38" |
| Hero tap | Tap action supplied by the data source; region = slot bounds | DOC S9, S25, S26 | Static launch target (S20) |
| Ambient variant | Variant in ambient mode switching alpha | DOC S16, S21 | none needed |
| M1 wake resolve | Animated variant transition (WFF v4 and later; PW3 gets v5) | DOC S16, S5 | Instant switch |
| M2 pulse, M3 bead | Transform on alpha or arc angles driven by the seconds source, with the built-in animation easing | DOC pieces S13, S15, S17; SPIKE | Drop the motion. The static design stands alone. |
| Burn-in shift | System | UNVERIFIED for WFF faces | Self-shift (section 4, rule 5) |
| Face settings (health stat, motion) | User configurations | DOC S36 | Fixed defaults |
| Two screen sizes | One scaled layout | DOC S7 | Per-size layouts (S7) |
| Tile | Companion tile service | DOC S28 | none needed |
| List, detail, reply | Companion app screens | DOC S32 | none needed |
| Notifications, reply actions | Companion or phone app | DOC S29, S30 | none needed |
| Open on phone | Companion remote-activity launch, or the bridged notification's built-in button | DOC S29 | none needed |
| Distinct haptics | Per-alert notification channels with vibration patterns | DOC S31; Pixel Watch honouring them UNVERIFIED | Companion vibrates on the event and posts to a silent channel, respecting Do Not Disturb |

### 8.3 What WFF cannot do, and the fallback ladder

Not possible in the face:

1. Anything outside a slot reacting to agent state (S10). By design nothing outside does.
2. Logic, timers or network in the face (S7).
3. Haptics or sound from the face. Notifications carry them.
4. Guaranteed refresh faster than the complication system allows (S25). Notifications carry time-critical alerts; the face may lag.
5. Free-form vector shapes (S17). Glyphs are images.
6. A reliable tap target on an 18 px rim band. The ring is display only.

Fallback ladder for the agent layer, taken in order if a spike fails:

| Level | Agent layer | Cost |
|---|---|---|
| L0 (target) | Two slots, ring and hero drawn by WFF from one packed snapshot | none |
| L1 | Seven slots: hero plus one per berth, each carrying its code directly | No arithmetic decode. Seven of eight slots, seven data sources, updates not atomic. |
| L2 | Companion renders the ring and hero as images with ambient variants; the face only places them (S10). This is the rendering route the technical draft starts from. | No WFF motion. Image scaling quality is a SPIKE. |
| L3 | Stock face plus the companion's short-text complication, an ongoing-activity or Live Update indicator (S27), and the Tile | No custom face. |

## 9. Mockup frames to draw next

Draw F1 alone first. Review it at true size on the watch, at arm's length, before drawing anything else.

Common face data unless stated: 10:42, Fri 18 Dec, battery 82%, steps 6412. PNG at 456 x 456 or 408 x 408, round mask, black field, JetBrains Mono NL, tokens from 2.7 only. 41 mm frames are the 45 mm composition scaled by 408/456, not a re-layout.

Fixture sessions:

| Id | Harness | Title |
|---|---|---|
| S1 | `claude` | api-refactor |
| S2 | `codex` | auth-tests |
| S3 | `antigravity` | landing-page |
| S4 | `claude` | db-migration |
| S5 | `codex` | ci-flake-hunt |
| S6 | `claude` | docs-site |
| S7 | `antigravity` | perf-audit |
| S8 | `codex` | sdk-bump |
| S9 | `claude` | billing-webhooks |
| S10 | `codex` | lint-cleanup |
| S11 | `antigravity` | onboarding-flow |
| S12 | `claude` | search-index |

| Frame | Size, mode | Exact state data | Must show |
|---|---|---|---|
| F1 `face45-legend-6` | 45 mm, interactive | S1 `needs_input` 4m, S4 `stalled` 14m, S3 `error` 6m, S2 `done` 2m, S5 `working`, S6 `idle` | All six berth styles in order B1 to B6. Hero: diamond, 1, NEEDS INPUT, "CL · 4m". |
| F2 `face45-clear-3` | 45 mm, interactive | S1, S2, S5 `working` | B1 to B3 thin with the bead at its second position. Hero CLEAR: disc, 3, WORKING. |
| F3 `face45-overflow-12` | 45 mm, interactive | S1 `needs_input` 9m, S9 `needs_input` 3m, S4 `stalled` 14m, S2 `done` 5m, S8 `done` 1m, S5 S6 S7 S10 S12 `working`, S3 S11 `idle` | B1 to B5 = S1, S9, S4, S2, S8. B6 = `working` plus echo arc. Hero: diamond, 2, NEEDS INPUT, "CL · 9m". |
| F4 `face45-no-link` | 45 mm, interactive | Last snapshot 10:30: S1 `needs_input`, S2 `working`, S5 `working` | B1 ghost rails, B2 and B3 ghost thin. Hero: slashed ring, NO LINK, "last 12m". |
| F5 `face45-ambient-legend-6` | 45 mm, ambient | Same as F1 | Rails, outline glyph, Light time, hidden meta and utility row. |
| F6 `face41-legend-6` | 41 mm, interactive | Same as F1 | Small-size check. |
| F7 `face45-single-stalled` | 45 mm, interactive | S4 `stalled`, last event 22m ago | B1 only, 3 long pieces. Hero: triangle, 1, STALLED, "CL · 22m". |
| F8 `face45-zero` | 45 mm, interactive | No sessions | No ring. NO SESSIONS. |
| F9 `face45-done-notice` | 45 mm, interactive | S2 `done` 2m, S1 `working`, S5 `working` | Hero NOTICE: check, 1, DONE, "CX · 2m". Beads on B2 and B3. |
| F10 `face45-ambient-clear-3` | 45 mm, ambient | Same as F2 | Calm ambient. |
| F11 `face41-ambient-worst` | 41 mm, ambient | 08:08, Wed 28 Sep, S1 to S10 all `needs_input` | Six rail berths, echo, hero "9+". Report lit area; must be 12% or less. |
| F12 `face45-legend-6-cvd` | 45 mm, interactive | Same as F1, three panels: greyscale, protanopia, deuteranopia | Every state still identifiable. |
| T1 `tile45-mixed` | 45 mm Tile | F3 data | Strip 2, 1, 0. Rows: S1 "api-refactor" 9m, S9 "billing-webhooks" 3m, both tinted. Edge button "All 12". |
| T2 `tile41-clear` | 41 mm Tile | F2 data | No strip. Rows: S1, S2 `working`, neutral. Edge button "All 3". |
| L1 `list45-legend-6` | 45 mm list | F1 data | Header "3 need you", six rows in order. |
| D1 `detail45-approval` | 45 mm detail | S1 `needs_input` 4m, ask "Migration drops column users.legacy_id. Proceed?", capabilities `approve`, `deny`, `open` | Approve and Deny side by side, Open on phone below. |
| D2 `detail45-stalled` | 45 mm detail | S4 `stalled`, "No activity for 14m", last message "Running integration tests", capability `open` | Edge button "Open on phone". |
| R1 `reply45-choice` | 45 mm reply | S9 `needs_input`, ask "Retry failed webhooks for how long?", options "24 hours", "72 hours", "Never", capabilities `choice`, `text`, `open` | Options, quick texts, Voice and Keyboard, Open on phone. |
| R2 `reply45-sending` | 45 mm reply | S1, "Approve", 2 s left | Countdown ring and Cancel. |
| N1 `notif-board` | 45 mm, four cards | S1 `needs_input`, S4 `stalled`, S3 `error`, S2 `done` | Section 6.5 content, `needs_input` shown expanded with Approve, Deny, Reply. |

## 10. Open decisions for the human

Each has a default already drawn into this spec.

| # | Decision | Default here | Alternative |
|---|---|---|---|
| 1 | Urgency order (one order for relay, face, Tile and list) | `needs_input`, `stalled`, `error`, `done`, `working`, `idle` | The technical draft's: `stalled`, `error`, `needs_input`, `done`, `working`, `idle` |
| 2 | Reply safety | Every reply waits out a 3 s undo window; voice and keyboard also need an explicit Send | Confirm dialog for approvals, or instant send |
| 3 | No-link alerting | Face, Tile and list only | Notify after N minutes without link |
| 4 | Health stat | Steps by default, heart rate as a setting | Heart rate by default |
| 5 | Watch and wrist | Designed for both sizes; ring fills clockwise from 12, which favours the left wrist | Mirror for the right wrist |
| 6 | Session titles | Shown in list, detail, Tile and notifications; never on the face | Short title on the hero meta line |
| 7 | Typeface | JetBrains Mono NL for the whole face | Decide on frame F1 |
| 8 | Face rendering route | Ring and hero drawn by WFF from numeric codes (L0), images as fallback (L2) | The technical draft's: images from the data source first |
| 9 | Distinct haptics | Wanted; they need watch-local alerts | Accept the default buzz with bridged notifications |
| 10 | Face slots | Two fixed slots for the agent layer; time, date, battery and steps drawn natively at fixed positions | The technical draft's: six user-reassignable slots |

## 11. Unverified items and method notes

| # | Item | Status |
|---|---|---|
| U1 | Panel resolution 408 / 456 px | One carrier spec page (S1). Consistent with Google's "10% / 40% more screen" claims (S2) against the previous model's 384 px (from memory). |
| U2 | Density and dp size | 320 ppi from spec snippets; 2.0 density, 204 dp and 228 dp are inferred. This decides which side of the 225 dp breakpoint each watch falls on. Read the window size and density from the device over adb. |
| U3 | Bezel width | No figure found. |
| U4 | System overlays on the face | Bottom icon is documented (S27). Top status area and exact sizes are not. The keep-outs are estimates. |
| U5 | Burn-in shifting of WFF faces | Documented for apps only (S24). A 2022 statement about brightness shifting on the first Pixel Watch was seen in a search summary (S38). |
| U6 | Timelines, validity ranges and time-dependent text in the WFF renderer | Documented for data sources (S25), not for WFF rendering. |
| U7 | Expressions mixing clock and complication sources; exactness of large ranged values in the expression engine | Not shown in the docs. |
| U8 | Real push-to-face latency, interactive and ambient | Not measured. |
| U9 | Steps and heart-rate tags on Pixel Watch 3 | Forum reports only, seen in search summaries (S37). |
| U10 | Weight selection for a bundled font family | Font files are documented (S19); matching static weights is not confirmed. |
| U11 | Custom vibration patterns and amplitude control on Pixel Watch | API documented (S31); device behaviour not confirmed. |
| U12 | Tile update rate limits; exact Material 3 tile component names | Not confirmed. |
| U13 | First-run consent for a non-customizable slot bound to a third-party source | Not found. |
| U14 | Low-bit ambient on Pixel Watch 3 | Assumed not required. |
| U15 | Ambient refresh cadence for WFF faces | Once per minute is stated for apps (S24) only. |
| U16 | Legibility thresholds (20 and 16 arcmin) | Human-factors rule of thumb seen in a search summary (S39); the page could not be opened. |
| U17 | Ambient pixel figures | Rasterized in memory with Cascadia Mono Light as a stand-in for JetBrains Mono, at 4x supersampling, inside the circular screen. Not the real font or renderer. |
| U18 | Colour-vision figures | Machado et al. severity 1.0 matrices (S34) applied in linear RGB, ΔE76 in CIELAB. Indicative only. |
| U19 | Font metrics | 0.6 em advance and 0.73 em cap height for JetBrains Mono are from memory; confirm against the bundled file. |
| U20 | Wear Material 3 numeric type scale and default neutrals | Not retrieved. Companion surfaces use role names. |
| U21 | Visual check | None. Geometry, fits, contrast and pixel budget are arithmetic. The first visual check is frame F1. |
| U22 | Technical spec | `docs/technical-spec.md` is an unapproved parallel draft, read as it stood on 2026-12-18. Sections 6.3 to 6.6 here depend on it. |
| U23 | Tile fit | Two 48 dp rows plus edge button is a standard two-row layout (S28); the exact heights at 204 dp were not retrieved. |

## 12. Sources (all accessed 2026-12-18)

| Id | Source |
|---|---|
| S1 | https://www.o2.co.uk/help/phones-sims-and-devices/google/pixel-watch-3-android-wear-os/specifications |
| S2 | https://blog.google/products-and-platforms/devices/pixel/google-pixel-watch-3/ |
| S3 | https://9to5google.com/2026/12/01/wear-os-7-1-pixel-watch-update/ |
| S4 | https://developer.android.com/training/wearables/versions/7/changes |
| S5 | https://developer.android.com/training/wearables/wff |
| S6 | https://developer.android.com/training/wearables/versions/5/changes |
| S7 | https://developer.android.com/training/wearables/wff/setup |
| S8 | https://developer.android.com/reference/wear-os/wff/complication/complication-slot |
| S9 | https://developer.android.com/reference/wear-os/wff/complication/bounding |
| S10 | https://developer.android.com/reference/wear-os/wff/complication/complication |
| S11 | https://developer.android.com/reference/wear-os/wff/complication/default-provider-policy |
| S12 | https://developer.android.com/reference/wear-os/wff/common/attributes/source-type |
| S13 | https://developer.android.com/training/wearables/wff/expressions and https://developer.android.com/reference/wear-os/wff/common/attributes/arithmetic-expression |
| S14 | https://developer.android.com/training/wearables/wff/transform/content |
| S15 | https://developer.android.com/reference/wear-os/wff/common/transform/transform and https://developer.android.com/reference/wear-os/wff/common/transform/animation |
| S16 | https://developer.android.com/reference/wear-os/wff/common/variant/variant |
| S17 | https://developer.android.com/reference/wear-os/wff/group/part/draw/part-draw , https://developer.android.com/reference/wear-os/wff/group/part/draw/shape/arc , https://developer.android.com/reference/wear-os/wff/group/part/draw/style/stroke |
| S18 | https://developer.android.com/reference/wear-os/wff/group/part/image/part-image |
| S19 | https://developer.android.com/reference/wear-os/wff/group/part/text/font and https://developer.android.com/reference/wear-os/wff/group/part/text/decoration/outline |
| S20 | https://developer.android.com/reference/wear-os/wff/common/launch |
| S21 | https://developer.android.com/training/wearables/wff/ambient |
| S22 | https://developer.android.com/docs/quality-guidelines/wear-app-quality |
| S23 | https://developer.android.com/design/ui/wear/guides/surfaces/watch-faces |
| S24 | https://developer.android.com/training/wearables/always-on |
| S25 | https://developer.android.com/training/wearables/complications/exposing-data |
| S26 | https://developer.android.com/reference/kotlin/androidx/wear/watchface/complications/data/RangedValueComplicationData |
| S27 | https://developer.android.com/training/wearables/notifications/ongoing-activity , https://developer.android.com/training/wearables/notifications/live-updates , https://developer.android.com/develop/ui/compose/notifications/live-update |
| S28 | https://developer.android.com/design/ui/wear/guides/foundations/common-layouts/tiles , https://developer.android.com/training/wearables/tiles/get_started , https://developer.android.com/training/wearables/tiles/update , https://developer.android.com/training/wearables/widgets/migration |
| S29 | https://developer.android.com/training/wearables/notifications and https://developer.android.com/training/wearables/notifications/bridger |
| S30 | https://developer.android.com/training/wearables/user-input/wear-ime and https://developer.android.com/training/wearables/user-input/voice |
| S31 | https://developer.android.com/develop/ui/views/haptics/haptics-apis |
| S32 | https://developer.android.com/jetpack/androidx/releases/wear-compose and https://developer.android.com/design/ui/wear/guides/foundations/screen-sizes |
| S33 | https://github.com/JetBrains/JetBrainsMono |
| S34 | https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html |
| S35 | https://www.w3.org/TR/WCAG22/ |
| S36 | https://developer.android.com/reference/wear-os/wff/user-configuration/user-configurations |
| S37 | https://forum.developer.samsung.com/t/pixel-watch-3-hr-tag-expression-issues/34509 and https://forum.developer.samsung.com/t/hr-tag-on-pw3/37472 (search summaries only, pages not opened) |
| S38 | https://9to5google.com/2022/10/20/pixel-watch-screen-burn-in/ (search summary only, page not opened) |
| S39 | https://www.fhwa.dot.gov/publications/research/safety/98057/ch03.cfm (search summary only, connection refused when opened) |

## 13. Differences from `docs/technical-spec.md` (draft of 2026-12-18)

Listed so that one of the two drafts can be changed. Visual language is this spec's call; behaviour and data are the technical spec's.

| Topic | Technical draft | This spec | Reason and proposed resolution |
|---|---|---|---|
| Urgency order | `stalled`, `error`, `needs_input`, `done`, `working`, `idle` | `needs_input`, `stalled`, `error`, `done`, `working`, `idle` | A blocked agent loses time for certain; a stall is a suspicion. Human decides (decision 1). One order everywhere. |
| State colours | Green working, amber needs input, red stalled and error, blue done, grey idle | Tokens in 2.7 | Two states share red, and red against green fails the colour-blind requirement. Use 2.7. |
| Agent layer on the face | Pip bitmap in an image slot plus a count in a text slot | Ring and hero drawn by WFF from numeric codes; images as fallback L2 | Sharp at both sizes, exact geometry, ambient variants and motion without re-rendering. The technical draft's concern (expression support) is why 8.2 marks a SPIKE. Its spike K1 should test both a ranged-value-driven arc and an image. Decision 8. |
| Slots | Six, all user-reassignable; steps, heart rate, battery and date from system sources | Two fixed slots; time, date, battery and steps native at fixed positions | A stable glance needs fixed geometry. Decision 10. |
| Harness marks | One letter: C, X, A | Two letters: CX, CL, AG | "C" can be read as either `codex` or `claude`. Use two letters. |
| Canvas | 450 units | 456 units | 45 mm renders 1:1, so the geometry tables are device pixels. |
| Tile | Up to four sessions with Reply, Open on phone and Away chips | Attention strip, two session rows, "All N" edge button | 48 dp targets (S22) and the two-row layout rule (S28) leave room for two rows. Replies start one level down. |
| Away toggle | On the Tile | Footer of the session list | No room on the Tile at 48 dp. Only needed if hold-while-away is approved. |
| Ambient time | "Outline weight" | Light 300 | Both are expressible: WFF has font weights and an outline text decoration (S19). This spec picks Light 300 because its lit area is the one estimated in section 4. Hollow outlined digits can be compared on frame F5. |
| Alert haptics | Default buzz (bridged notifications) | Distinct pattern per alert | Needs watch-local alerts. Decision 9. |

Requests to the technical spec (data the visuals need):

1. Send the last-event time of `stalled` sessions to the watch, so the face can show silence instead of time in state (2.5 rule 3).
2. Decide what the watch shows when every session is `idle`: the draft stops keepalives then, so the face reaches no link 12 minutes later. This spec draws that case quietly (2.5 rule 5), but it should be intended, not accidental.
3. Compute berth codes, hero code, count, monogram and overflow flag on the watch from the synced snapshot, in the order of section 3.
4. Keep the reply capabilities and the ask options in the watch snapshot. Sections 6.3 and 6.4 show nothing without them.
