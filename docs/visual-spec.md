# Agent Watch: visual spec

Version 0.2, 2026-12-18. Rewritten for D20 to D23: the F3b stack face in the cyan and pink palette, plus the watch views for reading messages. `docs/DECISIONS.md` wins where this file disagrees.

Version 0.1 (ring and hero face, warm state colours, JetBrains Mono) is kept unchanged as `docs/visual-spec-v0.1.md`. Section 14 lists every v0.1 decision that no longer holds and what replaced it. Section, U, S and decision numbers from v0.1 keep their meaning; new items are appended.

Seen so far: the mockup sheet `mockups/W1-W4.png` (drawn on the PC) and the P0 prototype captures in `android/screens/` (Wear OS 6 emulator). Nothing has been seen on the watch. Section 11 lists what is unverified.

This spec owns how things look and read. Behaviour, data and delivery belong to `docs/technical-spec.md`.

## 0. Conventions and vocabulary

| Item | Convention |
|---|---|
| Target | Pixel Watch 3, 45 mm, left wrist (D16). 456 x 456 px, 1 px = 0.0794 mm at 320 ppi, 1 dp = 2 px (U2). |
| Face units | px in a 456-unit master canvas (D6). 41 mm = master x 408/456 (0.8947), derived, not a v1 target. One layout, scaled by the renderer (S7). |
| App screens | px at 456 with dp in brackets. They are Compose layouts and reflow on other sizes. |
| Origin, centre | Top-left of the bounding square. C = (228, 228). |
| Angles | Clock degrees: 0° = 12 o'clock, clockwise (same as WFF `Arc`, S17). |
| Evidence tags | DOC = stated by a cited source. CALC = computed here. RENDER = measured on the mockup PNG. P0 = built and captured on the emulator by the prototype, not on the watch. SPIKE = needs an on-device proof. UNVERIFIED = no source found. |

Session states (ids exactly as in the brief). One word per state on every surface (decision 13):

| State id | Class | Glyph | Word | Kind code |
|---|---|---|---|---|
| `needs_input` | ALERT | diamond | NEEDS YOU | 6 |
| `needs_input`, `ask.kind = suspected_approval` | ALERT | hollow diamond | MAY NEED YOU | 9 |
| `stalled` | ALERT | triangle | SILENT | 5 |
| `error` | ALERT | cross | ERROR | 4 |
| `done` | QUIET | check | DONE | 3 |
| `working` | WORKING | dot | WORKING | 2 |
| `idle` | QUIET | open ring | IDLE | 1 |

Conditions (never reported as a session state): empty slot = 0, NO LINK = 7, "+N more" = 8.

Harness tags (D23): CLAUDE, CODEX, ANTIGRAVITY, always spelled out. No surface drawn here needs the two-letter marks of D5.

Session label (D23): `basename(cwd)`, 12 characters at most, made by the relay (longer names become 11 characters plus "…").

Sample fleet used in every frame (Fri 18 Dec, 14:37):

| Label | Harness | State | Age |
|---|---|---|---|
| agent-watch | `claude` | `needs_input` (approval) | 4m |
| seed | `codex` | `stalled` | 12m |
| arcane-duel | `antigravity` | `error` | 2m |
| umbra | `claude` | `working` | 34m |
| umbra | `codex` | `working` | 8m |
| seed | `antigravity` | `done` | 21m |

## 1. Design intent and the one glance

Concept: a stack of what needs you. Each alerting session is one row under the time, most urgent on top. Everything else is small, dim and below.

Rules:

1. The face answers one question first: "is anything stalled or waiting on me?" A bright row with a pink glyph under the time = yes. No bright row = no.
2. Bright means it needs you. Alert rows use full cyan and pink in a plum pill. Rows that do not need you are dim and have no pill.
3. No state is told by hue alone in the rows: glyph shape, state word and pill carry it. D20 has two hues and both are also used for calm elements (pink date, pink ring, cyan text), so the alert signature is structural, not a colour.
4. Order is the urgency order of D1. Row 1 is always the most urgent thing.
5. Position is stable. Date and time never move. The three row slots, the summary line and the health row sit at fixed positions. The ring fills clockwise from 12 (D16).
6. Fail visible. When data is not fresh the face says NO LINK in row 1. It never shows a last-known state as current, and calm is never a default.
7. The face is a status board, not an alarm. Alerts ride notifications and haptics (section 6), because complication refresh is not guaranteed to be fast (S25).
8. Reading text is a wrist-distance task (35 cm). At arm's length (65 cm) the face only has to show whether bright rows exist and how many.

Glance map:

| Look | Question | Element | Channels |
|---|---|---|---|
| Under 1 s, 65 cm | Does anything need me? How many? | Bright rows with pink glyphs, 0 to 3 | brightness, count, position |
| Second look, 35 cm | Which session, what kind, which harness, how long? | Label, glyph, state word, tag, age | text, shape |
| Second look | What else is running? | Summary line, quiet rows, ring | text, dim tone |

Legibility on the 45 mm watch (CALC, 320 ppi; cap height 0.71 em and x-height 0.53 em of the mockup font):

| Element | px | mm | Visual angle | Reads as |
|---|---|---|---|---|
| Time digits | 47 | 3.72 | 19.7′ at 65 cm | text at arm's length |
| Alert glyph | 18 | 1.43 | 7.6′ at 65 cm, 14.0′ at 35 cm | a pink mark at arm's length, a shape at wrist distance |
| Row label, cap / x-height | 14.9 / 11.1 | 1.19 / 0.88 | 11.6′ / 8.6′ at 35 cm | text at wrist distance |
| Age digits | 14.2 | 1.13 | 11.1′ at 35 cm | text at wrist distance |
| Health digits | 15.6 | 1.24 | 12.2′ at 35 cm | text at wrist distance |
| Date caps | 11.4 | 0.90 | 8.9′ at 35 cm | small text |
| State word caps (13 px) | 9.2 | 0.73 | 7.2′ at 35 cm | too small, see decision 12 |
| Harness tag caps (11 px, cyan on dim cyan 3.6:1) | 7.8 | 0.62 | 6.1′ at 35 cm | too small and too faint, see decision 12 |
| Summary text x-height (dim cyan 3.5:1) | 8.4 | 0.67 | 6.6′ at 35 cm | the weakest text on the face |

Working floor used in this spec: text that must be read is 8′ cap height or more at 35 cm, at 7:1 contrast or more (U16). Two F3b elements are under it (decision 12).

## 2. Watch face layout (F3b, D21)

Reference drawing: `mockups/F3b-stack-harness.svg` (approved). All numbers below are read from its generator.

### 2.1 Platform constraints that shape the layout

| Fact | Value | Tag | Source |
|---|---|---|---|
| Display | 456 x 456 px (45 mm), 408 x 408 px (41 mm), round LTPO AMOLED, 1 to 2000 nits | DOC, single source for px | S1, S2 |
| Face technology | Watch Face Format is mandatory. The face is resource-only and ships separately from the wear app | DOC | S5, S6, S7 |
| Slots | At most 8 complication slots. The bounding area is the tap region | DOC | S8, S9 |
| Live data | `COMPLICATION.*` values exist only inside a `Complication` element. `LONG_TEXT` exposes text, title and images; `RANGED_VALUE` adds a number; `WEIGHTED_ELEMENTS` exposes colours and weights | DOC | S10 |
| Ring drawing | `WeightedStroke` on an `Arc` takes its colours and weights from a `WEIGHTED_ELEMENTS` slot, with `discreteGap` and round caps | DOC, P0 | S40 |
| Native data | Time, date, battery, heart rate need no slot | DOC; heart rate on the watch is a SPIKE (U9) | S12 |
| Shapes | Line, Arc, Rectangle, Ellipse, RoundRectangle only. Glyphs are images | DOC | S17 |
| Ambient budget | 15% of pixels lit or less; outlines instead of fills; keep positions; always show the time | DOC | S22, S24 |
| Burn-in | Keep critical content 10 px or more from the edge. The system shifts content (stated for apps) | DOC for apps, UNVERIFIED for WFF faces | S24 |
| Refresh | Push no more often than once per 5 minutes on average. Slower in ambient | DOC | S25 |
| System overlays | Ongoing-activity icon at the bottom of the face. The P0 emulator capture shows the charging icon at about x 214 to 242, y 414 to 448 | DOC, P0 | S27 |

### 2.2 Canvas and safe zones

| Zone | 456 master | 408 derived | Rule |
|---|---|---|---|
| Screen | circle r 228 | circle r 204 | Black field |
| Ring band, interactive | r 217.5 to 222.5 | r 194.6 to 199.1 | 5.5 px to the edge, as approved |
| Ring band, ambient | r 214 to 216 | r 191.5 to 193.3 | 12 px to the edge, for burn-in shift (S24) |
| Content | r 208 or less | r 186 or less | All text, pills and glyphs. Farthest ink: bottom corners of row 3 at r 205 |
| Top system zone | x 180 to 276, y 12 to 72 | x 161 to 247, y 11 to 64 | F3b puts the date here (y 52 to 64). Status icons at the top are UNVERIFIED (U4) |
| Bottom system zone | x 180 to 276, y 392 to 444 | x 161 to 247, y 351 to 397 | F3b puts the health row here (y 398 to 414). The system icon lands just under it (2.1). Check on the watch (U4, U33) |

### 2.3 Element geometry

x and y in px. "Row y" is the top of a row slot: 160, 224, 288 (pitch 64) at 456; 143.2, 200.4, 257.7 (pitch 57.3) at 408. Text positions are baselines.

| Element | 456 master | 408 derived | Content and style |
|---|---|---|---|
| Ring | 6 segments, centreline r 220, stroke 5, round caps. Segment i spans 60i + 4° to 60i + 56° | r 196.8, stroke 4.5 | 2.4 |
| Date | centred on x 228, baseline y 64, 16 px Bold caps, letter spacing 2 | baseline 57.3, 14.3 px | "FRI 18 DEC", pink. Widest month and weekday: 111 px |
| Time | centred on x 228, baseline y 132, 66 px Bold, letter spacing -1 | baseline 118.1, 59.1 px | "14:37", cyan, honours 12/24 h, no seconds. 166 px wide |
| Row pill | x 50, row y, 356 x 58, corner radius 22 | x 44.7, 318.5 x 51.9, radius 19.7 | plum fill |
| Row glyph | centre x 76, row y + 29, 18 px (half-size 9) | centre x 68, + 25.9, 16.1 px | pink |
| Row label | left x 96, baseline row y + 27, 21 px Bold. Box 238 px (to x 334) | x 85.9, + 24.2, 18.8 px, box 212.9 | cyan, ellipsis at the box edge |
| Row age | right x 388, baseline row y + 27, 20 px Bold. Box 46 px | right x 347.2, 17.9 px | cyan. "4m", "12m", "2h" |
| Harness tag | x 96, row y + 35, height 17, radius 5. Width 60 (CLAUDE), 52 (CODEX), 94 (ANTIGRAVITY). Text 11 px ExtraBold caps, letter spacing 0.6, centred, baseline row y + 48 | x 85.9, + 31.3, height 15.2. Widths 53.7, 46.5, 84.1. Text 9.8 px | dim cyan fill, cyan text |
| State word | left = tag right edge + 8, baseline row y + 49, 13 px Bold caps, letter spacing 1 | + 7.2, + 43.8, 11.6 px | pink. Longest: "MAY NEED YOU", 110 px |
| Summary line | one group centred on x 228: dots r 5.4 at y 370 (pitch 16), 8.6 px gap, text baseline y 376, 16 px Bold | dots r 4.8 at y 331.1, baseline 336.4, 14.3 px | cyan dots, dim cyan text "2 working · 1 done". Widest text 158 px |
| Health row | one group centred on x 228, baseline y 414, 22 px Bold: heart 16 px, "72", 27 px gap, battery 20 x 11, "84%" | baseline 370.4, 19.7 px, heart 14.3 px, battery 17.9 x 9.8 | pink icons, cyan numerals |
| Row tap band | x 50, y 157 + 64i, 356 x 64 | x 44.7, y 140.5 + 57.3i, 318.5 x 57.3 | section 5 |
| Bottom tap band | x 96, y 352, 264 x 72 | x 85.9, y 314.9, 236.2 x 64.4 | section 5 |

Notes (CALC):

1. In the approved drawing the summary group and the health row sit 14 px right of centre (group centres at x 242 and 243). That is a drawing slip. Build both groups centred on x 228.
2. Worst-case line 2 in a row: ANTIGRAVITY tag (94) + 8 + "MAY NEED YOU" (110) = 212 px from x 96, which ends at x 308. It clears the age box.
3. Row 3's bottom corners reach r 205, 12 px inside the ring.

### 2.4 Rim ring

Supersedes the v0.1 fleet ring (six styles, 18 px berths).

1. Six fixed berths. Berth 1 starts at 12 o'clock, then clockwise. Berth i shows session i in the order of section 3.
2. Colour by class: ALERT pink, WORKING cyan, QUIET (`done`, `idle`) dim pink. No session: not drawn.
3. Seven or more sessions: berths 1 to 5 are the five most urgent, berth 6 takes the class of the most urgent session not shown.
4. NO LINK: no ring at all.
5. Display only: no labels, no tap.
6. Class rides on colour alone here, so the ring is never the only place a state is shown. Rows and the summary line carry the same facts.

### 2.5 Rows

Supersedes the v0.1 hero block. Three slots at fixed positions. Anatomy of a row: line 1 = label and age, line 2 = harness tag and state word (D23).

Slot filling (computed by the wear app, D22):

1. Alerts = sessions in `needs_input`, `stalled`, `error`, in the order of section 3.
2. Up to 3 alerts: one alert row each, from slot 1 down.
3. More than 3 alerts: slots 1 and 2 = the two most urgent, slot 3 = "+N more" with N = alerts minus 2 (D21).
4. Free slots: `done`, then `working` sessions as quiet rows, same order rule (decision 11).
5. Nothing to show at all: slot 2 shows "ALL QUIET" (every session is `idle`) or "NO SESSIONS", centred on x 228, baseline row y + 35, 16 px Bold caps, letter spacing 2, dim cyan.
6. NO LINK: slot 1 = NO LINK banner, slots 2 and 3 empty, summary line empty, no ring.

Row variants:

| Part | Alert row | Quiet row | "+N more" | NO LINK banner |
|---|---|---|---|---|
| Container | plum pill | none | plum pill | 1.5 px dashed outline (6 on, 4 off), pink |
| Glyph | pink diamond, triangle or cross; hollow diamond for a suspected approval | cyan check (`done`) or dot (`working`) | none | pink slashed ring |
| Label | cyan | dim cyan | "+2 more", cyan | "NO LINK", cyan |
| Age | cyan | dim cyan | none | time since the last sync, cyan |
| Tag | dim cyan fill, cyan text | 1.5 px dim cyan outline, dim cyan text | none | none |
| Line 2 text | state word, pink | state word, dim cyan | the hidden alerts by kind, pink: "1 SILENT · 1 ERROR" | "LAST SYNC 14:25", pink |
| Tap | that session's messages (6.3) | same | session list (6.2) | session list |

Rules:

1. Age: `needs_input`, `error`, `done`, `working` count from entering the state. `stalled` counts from the last progress signal (silence, D9). Format is the system's short single unit: "4m", "2h", "3d" (S41); under one minute "now" (U31). It ticks without data updates.
2. Truncation: the relay delivers labels of 12 characters or less. The face also clips the label with an ellipsis at its 238 px box, so an unusually wide name cannot reach the age.
3. NO LINK has two loudness levels so a switched-off PC does not shout all weekend: the pink banner above when the last snapshot had any session above `idle`; the same banner in dim cyan (outline, glyph, texts) when nothing was running.
4. Same folder, same harness, two sessions: the later one gets a numeric suffix inside the 12 characters, "seed 2" (decision 15).

### 2.6 Type

Supersedes the v0.1 type scale (JetBrains Mono NL). The face uses the watch's system sans through WFF `SYNC_TO_DEVICE`, as the P0 face does (decision 14). The approved F3b drawing was rendered with Roboto Bold, and Segoe UI Black for the tags, as stand-ins; the watch font may run a few percent wider or narrower (U24).

| Role | Weight | 456 px | Colour | Ambient |
|---|---|---|---|---|
| `time` | Bold | 66 | cyan | hollow: 2 px cyan outline, no fill (fallback: solid at 78% alpha) |
| `date` | Bold, caps, +2 | 16 | pink | unchanged |
| `row.label` | Bold | 21 | cyan (quiet row: dim cyan) | unchanged |
| `row.age` | Bold | 20 | cyan (quiet row: dim cyan) | unchanged |
| `row.tag` | ExtraBold, caps, +0.6 | 11 (proposed 14) | cyan on dim cyan | cyan in a 1.5 px dim cyan outline |
| `row.word` | Bold, caps, +1 | 13 (proposed 15) | pink (quiet row: dim cyan) | unchanged |
| `summary` | Bold | 16 | dim cyan | unchanged |
| `health` | Bold | 22 | cyan | hidden |

App screens use the system font at these sizes: list label 28 px (14 sp) Bold, list age 24 px Bold, list tag 16 px ExtraBold, list state word 18 px Bold caps, screen title 24 px Bold, message body 24 px (12 sp) Regular on a 30 px line, bubble time and "more" 20 px Bold, bar labels 20 px Bold. Sizes are sp, so the system font-size setting scales them.

### 2.7 Colour (D20)

Supersedes the v0.1 state colours (D2). Fixed, not themeable.

| Token | Hex | Contrast on black | Use |
|---|---|---|---|
| `bg` | #000000 | | Face, Tile and app background |
| `cyan` | #5FD8E6 | 12.4 | All text and numerals, working dot, WORKING ring segments, primary button fill |
| `pink` | #EE76CC | 8.1 | Alert glyphs, state words of alerts, date, ALERT ring segments, health icons, ask-card outline |
| `plum` | #1B0F19 | 1.13 | Fills only: alert pills, agent bubbles, ask card |
| `cyan.dim` | #2B6C74 | 3.5 | Tag fills, outlines, quiet rows, secondary text of 16 px Bold or more |
| `pink.dim` | #4A2340 | 1.6 | QUIET ring segments, faint outlines. Never text |
| `on.cyan` | #000000 | | Text on a cyan-filled button |

Colour rules:

1. Cyan on plum is 11.0:1 and pink on plum 7.2:1, so pills and bubbles do not cost legibility.
2. Cyan on dim cyan is 3.6:1. That is the harness tag as approved, at 11 px (decision 12).
3. Plum on black is 1.13:1. The pill is a soft container indoors and close to invisible in daylight. Rule 2 of section 1 (brightness) must carry the alert without it (decision 20).
4. Pink is not exclusive to alerts (date, ring, health icons). The alert mark is a pink glyph at the left of a row, never pink by itself.
5. Colour vision (UNVERIFIED, U18): not simulated for this palette. Cyan (L* 80) and pink (L* 66) differ in lightness as well as hue, and no row state depends on telling them apart. The ring does (2.4 rule 6).

### 2.8 Glyphs

Images, because WFF has no free paths (S17). White on transparent, tinted by the face (S18). Each has a filled and a 2 px outline variant (ambient).

| Glyph | Shape | Used for |
|---|---|---|
| `g.needs_input` | Diamond | `needs_input` |
| `g.suspected` | Hollow diamond, 2 px | suspected approval |
| `g.stalled` | Triangle, point up | `stalled` |
| `g.error` | Diagonal cross, two round-ended bars | `error` |
| `g.done` | Check mark, round ends | `done` |
| `g.working` | Filled disc | `working` |
| `g.idle` | Open ring | `idle` (list only) |
| `g.no_link` | Open ring with a diagonal slash | NO LINK |
| `g.heart`, `g.battery`, `g.phone` | Line icons | health row, open on phone |

Sizes: 18 px on the face, 24 px in list rows, 16 px in screen titles and the ask card.

### 2.9 State encoding matrix

| State | Row | Glyph | Word | Text tone | Ring | Summary line |
|---|---|---|---|---|---|---|
| `needs_input` | pill, sorted first | diamond | NEEDS YOU | bright | pink | |
| suspected approval | pill | hollow diamond | MAY NEED YOU | bright | pink | |
| `stalled` | pill, after `needs_input` | triangle | SILENT | bright | pink | |
| `error` | pill, after `stalled` | cross | ERROR | bright | pink | |
| `done` | quiet row if a slot is free | check | DONE | dim | dim pink | "1 done" |
| `working` | quiet row if a slot is free | dot | WORKING | dim | cyan | "2 working" plus one dot each |
| `idle` | never on the face | open ring | IDLE | dim | dim pink | "3 idle" only when nothing else is running |
| NO LINK | dashed banner in slot 1 | slashed ring | NO LINK | bright or dim (2.5 rule 3) | none | empty |

## 3. Ordering and cases

Ordering (computed by the relay and the wear app, identical on every surface):

1. By urgency (D1): `needs_input`, `stalled`, `error`, `done`, `working`, `idle`.
2. Within a state: longest in that state first.
3. Final tie-break: session id, so the order is stable.

| Case | Slot 1 | Slot 2 | Slot 3 | Summary line | Ring |
|---|---|---|---|---|---|
| No sessions | empty | NO SESSIONS | empty | empty | none |
| All idle (3) | empty | ALL QUIET | empty | "3 idle" | 3 dim pink |
| Calm: 2 working, 1 done | quiet: seed, DONE, 21m | quiet: umbra, WORKING, 34m | quiet: umbra, WORKING, 8m | 2 dots, "2 working · 1 done" | dim pink, cyan, cyan |
| 1 alert, 2 working, 1 done | alert | quiet: `done` | quiet: first `working` | same | pink, dim pink, cyan, cyan |
| 2 alerts | alert | alert | quiet: `done` | same | 2 pink, then the rest |
| 3 alerts (the sample fleet, F3b) | agent-watch, NEEDS YOU | seed, SILENT | arcane-duel, ERROR | 2 dots, "2 working · 1 done" | 3 pink, 2 cyan, 1 dim pink |
| 5 alerts | most urgent | second | "+3 more", "1 SILENT · 2 ERROR" | as counted | 5 pink, then the rest |
| NO LINK | banner, "12m", "LAST SYNC 14:25" | empty | empty | empty | none |

Rules:

1. Rows never slide or animate when the order changes. The swap is instant.
2. The summary line counts every `working` and `done` session, whether or not it also has a quiet row. Zero parts are left out. Dots: one per `working` session, 4 at most.
3. An alert can only be hidden behind "+N more"; it is never dropped for a quiet row.

## 4. Ambient / always-on

Mockup: `mockups/W1-face-ambient.svg`. Same data, same positions (S24).

| Element | Ambient treatment |
|---|---|
| Time | Hollow: 2 px cyan outline, no fill |
| Date | Unchanged |
| Ring | Moves in to centreline r 215 and thins to 2 px. ALERT pink, WORKING dim cyan, QUIET dim pink |
| Alert pill | No fill. 1.5 px pink outline at 55% alpha |
| Alert glyph | 2 px outline variant, pink |
| Label, age, state word | Unchanged |
| Harness tag | No fill. 1.5 px dim cyan outline, cyan text |
| Quiet rows | Hidden |
| Summary line | Dots become 1.5 px outlines; text unchanged |
| Health row | Hidden |
| NO LINK banner | Unchanged (it is already an outline) |
| Motion | None |

Lit-pixel budget (RENDER: the frame rasterized at 456 x 456, pixels above 6% of full scale counted inside the round screen, antialiased edges included):

| Frame | Pixels lit | Mean level | Platform limit (S22, S24) |
|---|---|---|---|
| W1: sample fleet, 14:37 | 11.8% | 4.6% | 15% |
| Worst case: 08:08, three rows with 12-character labels, ANTIGRAVITY tags, "59m", "12 working · 10 done" | 13.7% | 5.5% | 15% |
| F3b interactive, for comparison | 45.6% | 9.3% | none |

Rules:

1. Budget: every ambient frame stays under the platform's 15%. v0.1's own 12% target is met by the typical frame and missed by the worst case; if a device screenshot measures above 14%, drop the tag outlines (about 0.5 points), then the pill outlines (about 3 points).
2. No filled shape larger than a text stroke in ambient. Outlines only (S24).
3. Elements keep their interactive positions (S24).
4. Burn-in: all ink stays 10 px or more from the edge (the ring moves in for this). Do not self-shift in version 1.
5. Fallback if the system does not shift WFF faces (UNVERIFIED, U5): shift the whole face group through a 4-step orbit of 3 px, one step per minute.
6. Stale data: NO LINK applies in ambient exactly as in interactive.

## 5. Interaction on the face

Supersedes the v0.1 single hero target.

| Target | Region (456) | dp | Action |
|---|---|---|---|
| Row slot 1, 2, 3 | x 50, y 157 / 221 / 285, 356 x 64 each | 178 x 32 | Alert or quiet row: that session's messages (6.3). "+N more", NO LINK, ALL QUIET: session list (6.2). Empty slot: nothing |
| Bottom band (summary line and health row) | x 96, y 352, 264 x 72 | 132 x 36 | Session list (6.2) |
| Ring, time, date | none | | Display only |

Rules:

1. The row bands touch each other, so there is no dead strip between rows. Each is 32 dp high, under the 48 dp guideline (S22): a wrong row is one back-swipe away, and the wrist test decides whether to keep per-row targets or make the whole stack one target that opens the list (U25).
2. The face cannot draw a pressed state. The screen change is the feedback.
3. If no data source is bound, the row slots render nothing and the bottom band opens the wear app through a static launch target (S20).

## 6. Companion surfaces

All surfaces use the D20 tokens of 2.7 on black. Words come from section 0. A primary button is a cyan fill with black text; a secondary button is a 2 px cyan outline with cyan text; a neutral button is a 1.5 px dim cyan outline.

### 6.1 Overview Tile (D7)

| Slot | Content |
|---|---|
| Title | Attention strip, count before glyph (D17): "1◆ 1▲ 1✕", three fixed pairs for `needs_input`, `stalled`, `error`, wider gap between pairs than inside one. Count in cyan and glyph in pink when above 0; both dim when 0. Glyph 16 dp. Shown only at 225 dp width or more (S28) |
| Main | Two rows: the two most urgent sessions (section 3). Row height 48 dp. State glyph 20 dp, label, age right-aligned; second line: harness name and state word. Alert rows: plum container, pink glyph and word. Other rows: 1.5 px dim cyan outline, cyan glyph, dim word |
| Bottom | Edge button "All 6" (total session count): plum container, cyan label |

Rules:

1. A row opens that session's messages. The edge button opens the list. The strip is not a target.
2. One session: one row. No sessions: "No sessions", no rows.
3. NO LINK: rows are replaced by "No link" and "Last sync 14:25". The edge button stays.
4. No action chips on the Tile. Replies start from the messages screen or the notification.
5. Freshness: push on change, plus a validity window on the timeline entry so the Tile flips to its no-link layout by itself (S28).
6. A preview image is required (S22).

### 6.2 Session list (mockup W2)

Reached from the face's bottom band, a "+N more" or NO LINK row, the Tile's edge button, and the app launcher. Every session is listed, not only alerting ones, and every row opens that session's messages.

| Part | Spec (px at 456, dp in brackets) |
|---|---|
| Structure | One scrolling list under the system time. Crown scroll, system scroll indicator. Items shrink and fade as they enter or leave at the screen edge (platform list behaviour, S32) |
| Title | First list item, centred, baseline y 66, 18 px Bold caps, letter spacing 1.5: "3 NEED YOU" in pink, then " · 6 SESSIONS" in dim cyan. No alerts: "ALL QUIET · 6 SESSIONS" in dim cyan. No sessions: "NO SESSIONS" |
| Row | x 46, 364 x 90, corner radius 26, on a 96 px pitch (48 dp per row). First row at y 82. Three rows fit, the fourth peeks |
| Row content | Glyph 24 px at x 80. Label 28 px Bold at x 108, baseline row y + 39. Age 24 px Bold, right x 392. Tag at row y + 51, height 24, text 16 px. State word 18 px Bold caps, baseline row y + 70, 10 px right of the tag |
| Alert row | Plum fill, pink glyph, pink state word, cyan label and age |
| Other rows | 1.5 px dim cyan outline, cyan glyph (check, dot, open ring), cyan label, dim cyan state word and age |
| Order | Section 3. No section headers, no filters, no swipe actions |
| NO LINK | First item becomes a banner: dashed pink outline, slashed ring, "NO LINK · last sync 12m ago". Rows below keep their last state at 60% alpha and still open the cached messages |
| Footer | "Away" toggle (D7), 104 px (52 dp) high, neutral outline, state in text: "Away: off" |
| Ambient | Fills become outlines as on the face; state words and labels stay; no scrolling |

### 6.3 Session messages (mockups W3, W3 strip, W4)

Replaces the v0.1 session detail. It answers "what did it say, and what does it want from me?" for any session. Data: the last 5 messages of the session (technical spec 4.6), plus the open ask and reply capabilities from the snapshot.

Layout at 456:

| Part | Spec (px at 456, dp in brackets) |
|---|---|
| Top | System time, then the title line: state glyph 16 px and the session label, 24 px Bold cyan, centred, baseline y 60. The title does not scroll |
| Status line | Baseline y 82, 17 px Bold caps, letter spacing 1, centred. Empty when the copy is fresh. Otherwise one of: "UPDATING" (dim cyan), "OFFLINE · COPY 18M OLD" (pink, slashed ring), "SENT 14:38 · WAITING FOR AGENT" or "QUEUED 14:38" (dim cyan, after a reply) |
| Thread | Scrolls under the title from y 84 down to the pinned bar (y 350) or to the screen edge when there is no bar. Oldest at the top, newest at the bottom. Crown scroll. Items are 8 px apart |
| Opening position | The end of the thread: the ask card if there is one, with the newest message above it; otherwise the newest message |
| Pinned bar | Bottom cap of the screen from y 350 (49 dp high at the centre), drawn inside a circle of r 220. It does not scroll. Present whenever at least one action is possible |

Thread items:

| Item | Spec |
|---|---|
| "Older messages on phone" | First item when the session has more than 5 messages. Neutral outline chip, 44 px high, phone glyph. Opens the session on the phone |
| Agent message | Plum fill, radius 18, x 46 to 388 (22 px short on the right). Role line: harness tag (filled, 24 px high) on the left, time on the right in dim cyan 20 px Bold |
| User message | 1.5 px dim cyan outline, no fill, x 68 to 410 (22 px short on the left). Role tag "YOU" as an outline tag. A reply sent from the watch or phone is an ordinary user message |
| Body text | 24 px (12 sp) Regular, cyan, 30 px line, 14 px padding. About 26 characters per line |
| Collapsed | 3 lines, then "… more" in dim cyan. The newest message shows up to 6 lines when there is no ask card |
| Expanded | A tap toggles the full stored text (500 characters at most, about 20 lines, a little over two screens). When the relay had to shorten the message the text contains " […] " and ends with a footer "cut · full text on phone", which opens the session on the phone |
| Time | "14:33" for today (12/24 h as the system), "Thu 16:20" for earlier days. Absolute, because a cached copy outlives relative ages |
| Ask card | Always the last item when the session is in `needs_input`. Plum fill, 2 px pink outline, radius 19, x 46 to 410. Header: diamond and the kind in pink 18 px Bold caps: "APPROVE?" (`approval`), "CHOOSE" (`choice`), "QUESTION" (`question`), "MAY NEED APPROVAL" (`suspected_approval`); on the right the live age in cyan 20 px Bold. Body: the ask text, 2 lines, then "… more"; a tap expands it |
| No agent text | For a harness whose replies cannot be captured yet (technical spec 4.6), a dim cyan line after the user's last message: "Agent replies are not captured for Antigravity" |

Pinned bar, by what the relay says can work (`reply_caps`):

| Capability | Bar, left to right |
|---|---|
| `approve` and `deny` | Deny (secondary, outline), phone glyph (neutral, 84 px wide), Approve (primary, filled). Labels 20 px Bold |
| `choice` or `text` | phone glyph (neutral), Reply (primary). Reply opens the reply screen (6.4) |
| `stalled` session | phone glyph (neutral), "Snooze 30m" (secondary) |
| `open` only | one segment: phone glyph and "Open on phone" (secondary) |
| nothing | no bar; the thread uses the whole screen |

Rules:

1. The ask card and the bar are drawn from the snapshot the watch already holds. They never wait for the message fetch.
2. The watch never offers an action the relay says cannot work, and never invents a state change: after a reply it shows the status line until the next snapshot.
3. Every reply, including Approve and Deny, passes the Sending step of 6.4 (3 s to cancel).
4. Loading: the cached copy is shown at once and refreshed in place. With no cache, two outline placeholders stand in for bubbles and the status line reads "UPDATING".
5. Offline (W4): when the refresh fails, the thread and ask card stay, dimmed to 55%, the status line shows the age of the copy, the ask shows "asked 14:33" instead of a live age, and the bar keeps only what still works: "Open on phone" while the phone is reachable, otherwise a dim line "PHONE NOT CONNECTED". Tapping the title area retries.
6. Ambient: message bodies and the ask text are hidden (privacy, and the 15% budget). What stays, as outlines: title, status line, bubble and card outlines, the ask kind, and the bar. The screen returns to the face after the system timeout (S24). Decision 16.
7. Primary action on the right: the watch is on the left wrist, so the right edge is nearest the operating hand.
8. The bar's middle segment is 42 dp wide, under the 48 dp guideline; it is the least used and least harmful action (U28).

### 6.4 Reply screen

Unchanged from v0.1 in structure; restyled in D20.

| Order | Element | Shown for capability | Spec |
|---|---|---|---|
| 1 | Context | always | The ask text or last message, two lines, dim cyan |
| 2 | Options | `choice` | One full-width secondary button per option label, 104 px (52 dp), four at most |
| 3 | Quick texts | `text` | "Yes", "No", "Continue" as full-width secondary buttons, 52 dp |
| 4 | Input row | `text` | Two neutral icon buttons side by side, 56 dp or more: Voice, Keyboard. Both hand off to system input (S30) |
| 5 | Open on phone | `open` | Neutral button with the phone glyph. Opens the session on the phone (D18 order) and shows the system confirmation (S29, S32) |

Sub-states (result names from the technical spec 4.5):

| Sub-state | Spec |
|---|---|
| Confirm (after voice or keyboard) | Transcript as body text. Primary edge button "Send". Secondary "Redo" |
| Sending (every reply, including Approve and Deny) | "Sending" plus the reply text, a 3 s cyan countdown ring around a Cancel button. Nothing leaves the watch before the countdown ends |
| Delivered | System success confirmation, then back to the messages |
| Queued | "Queued. Sends when the agent can take it." Dim cyan, no success tick |
| Failed | System failure confirmation, draft kept, "Retry" and "Open on phone" |
| Expired | "Too late: the agent moved on." |
| Pick an option (choice ask, speech matched no option) | The heard text in dim cyan above the option buttons (technical spec 4.5) |

### 6.5 Notifications (S29)

Version 1 posts on the phone and bridges to the watch (technical spec 5.6, D8). One notification per session, updated in place, cancelled when the session leaves the state that raised it. The system draws them; this spec fixes icon, accent, strings and actions.

| Alert | Style | Title | Text | Actions (only when the capability exists) | Importance |
|---|---|---|---|---|---|
| `needs_input` | Messaging | sender "agent-watch · Claude" | The ask text | Approve, Deny, Reply | High |
| `stalled` | Big text | "Silent · seed" | "No progress for 12m. Last: …" | Snooze 30 min | High |
| `error` | Big text | "Error · arcane-duel" | Error summary | none | High |
| `done` | Big text | "Done · seed" | Last message | Reply | Default |

Rules:

1. The small icon is the state glyph. The accent colour is pink for the three alerts and cyan for `done`.
2. Tapping a bridged notification opens the session on the phone (S29). The watch route to the same session is its row on the face or the Tile.
3. No notification for `working`, `idle` or NO LINK.
4. If alerts move to watch-local, tapping opens the messages screen on the watch and an explicit "Open on phone" action is added (S29).

### 6.6 Haptics (S31)

Unchanged from v0.1. Distinguishable by rhythm alone, because amplitude control may be absent.

| Alert | Rhythm | Pattern, ms (start delay, then on / off) | Total | Amplitude if controllable |
|---|---|---|---|---|
| `needs_input` | short, short | 0, 70, 110, 70 | 250 | 100% |
| `stalled` | long, long | 0, 250, 200, 250 | 700 | 100% |
| `error` | three medium | 0, 150, 100, 150, 100, 150 | 650 | 100% |
| `done` | one short | 0, 50 | 50 | 40% |

Rules:

1. One pattern per delivered alert. How often alerts repeat is the relay's decision (technical spec 3.7).
2. None for `working`, `idle`, NO LINK, or updates within the same state.
3. Silent under Do Not Disturb and Bedtime.
4. In-app send results use the system confirm and reject haptics.
5. These patterns need watch-local alerts. With bridged version 1 notifications the watch plays its own default pattern (U11, D8). See decision 9.

## 7. Motion

| Id | What | Status | Spec |
|---|---|---|---|
| M1 | Wake resolve | kept | Ambient to interactive: outlines fill in by cross-fade; alert rows switch first |
| M2 | Beckon pulse | parked until probe V3 | The diamond of a `needs_input` row: alpha 100% to 60% and back, 2 s period. Off by default |
| M3 | Working bead | superseded | Needed the 18 px berths of the v0.1 ring. Not replaced: liveness is the age and the summary line |

Never animates: time, date, labels, ages, the ring, row order changes, anything in ambient, anything over stale data. App screens use platform transitions only; the one custom motion is the 3 s countdown ring of 6.4.

## 8. Realizability: WFF vs wear app

### 8.1 What the face needs from the wear app (D22)

Five fixed slots, each defaulting to our own data source (S11, P0). Three of the eight slots (S8) stay free.

| Slot | The face must be able to read | Bounds (456) | Tap |
|---|---|---|---|
| ROW 1 to 3 | Row kind as a number (codes of section 0), label (12 characters), harness name, state word or line-2 text (up to 20 characters), age as time-dependent text, glyph image | x 50, y 157 + 64i, 356 x 64 | set by the source: session or list |
| SUMMARY | Text, and the working count as a number for the dots | x 96, y 352, 264 x 72 | list |
| RING | Six colour elements, always six, equal weights; an empty berth is a fully transparent element | arc band r 212 to 228, 0° to 360° (`BoundingArc`, S9) | none |

Carriage, as far as it is proven:

| Route | What it is | Evidence |
|---|---|---|
| P0 packing | `LONG_TEXT` rows. Title = label padded to 12 + harness name; text = state word padded to 9 + age. The face splits them with `subText` and `textLength`, shows the pill when the title is not empty, and tints a monochrome glyph image | P0: draws the three alert rows of F3b correctly on the emulator. Gives the face no number to branch on |
| Kind as a number | `RANGED_VALUE` rows: value = kind code, title and text as above, glyph chosen by `Condition` from bundled images with outline variants | DOC for the fields (S10); SPIKE for the whole |
| Kind without a number | Keep `LONG_TEXT`; quiet rows send an empty title (so no pill) and put their fields in the text, drawn by a second, dim set of elements | Uses only what P0 already proves; needs "MAY NEED YOU" (12 characters) to fit the packing |

What depends on a row kind: quiet rows (decision 11), the hollow diamond, the dashed NO LINK banner and its quiet variant, outline glyphs in ambient, "+N more" without a tag. Spike K1 should try the numeric route first.

### 8.2 Element by element

| Element | Realized by | Tag | Fallback |
|---|---|---|---|
| Time, 12/24 h, date | WFF native | DOC S12, P0 | none needed |
| Battery percent | WFF native | DOC S12, P0 | Spare slot with the system battery source (S11) |
| Heart rate | WFF native | DOC S12; SPIKE on the watch (S37, U9). P0 emulator shows "--" | Spare slot with the system heart-rate source |
| Font | `SYNC_TO_DEVICE` | P0 | Bundled font file (S19) |
| Any agent data on the face | Complication slots fed by data sources in the wear app | DOC S7, S8, S10, S11, S25; P0 | none: this is the only path |
| Ring | `Arc` with `WeightedStroke` from the RING slot | DOC S40, P0 | Six static arcs chosen by `Condition` on a packed number |
| Ring in ambient | Same arc at r 215, 2 px. Dimming only the WORKING elements needs per-element recolouring | SPIKE (U27) | Same colours at 2 px, or the whole ring at reduced alpha (P0) |
| Row pill, tag box | `RoundRectangle`, fill in interactive, stroke in ambient, switched by `Variant` alpha | DOC S16, S17; fill half is P0 | P0 ambient: fills simply hidden |
| Row texts | `PartText` templates bound to the slot's text fields, ellipsis on the label | P0 | none needed |
| Row age | Time-dependent complication text, short single unit | DOC S25, S41; P0 | "as of 14:25" text from the source |
| Row glyph | Bundled images chosen by kind, or the slot's monochrome image tinted pink | DOC S18; image route is P0 | Filled glyph in ambient too |
| Hollow time in ambient | `Outline` text decoration with a transparent fill | DOC for the decoration (S19); SPIKE for hollow (U26) | Solid time at 78% alpha (P0) |
| NO LINK | Timeline default entry after the validity window | DOC S25; renderer support UNVERIFIED on the watch (U6); P0 builds its timeline this way | Source pushes the banner when it sees the loss |
| Taps | Tap action supplied by each source; region = slot bounds | DOC S9, S25, S26; P0 | Static launch target (S20) |
| Ambient variant | `Variant mode="AMBIENT"` | DOC S16, S21; P0 | none needed |
| Burn-in shift | System | UNVERIFIED for WFF faces (U5) | Self-shift (section 4, rule 5) |
| Tile | Tile service in the wear app | DOC S28 | none needed |
| List, messages, reply | Compose for Wear screens: `ScreenScaffold` with a scrolling list; the pinned bar goes in its bottom (edge button) slot | DOC S32, S42; a three-segment bar in that slot is a SPIKE (U28) | One primary edge button, the other actions as the last list items |
| App screens in ambient | Ambient-aware composition | DOC S24 | Let the system return to the face |
| Notifications, reply actions | Phone app (bridged) | DOC S29, S30 | none needed |
| Open on phone | Remote-activity launch from the wear app | DOC S29 | none needed |
| Distinct haptics | Per-alert notification channels with vibration patterns | DOC S31; device behaviour UNVERIFIED (U11) | Default buzz (D8) |

### 8.3 What WFF cannot do, and the fallback ladder

Not possible in the face:

1. Anything outside a slot reacting to agent state (S10).
2. Logic, timers or network in the face (S7). One slot cannot see another slot's data, so "ALL QUIET" has to arrive as a slot's own content.
3. Haptics or sound from the face.
4. Guaranteed refresh faster than the complication system allows (S25). The face may lag; notifications carry urgency.
5. Free-form vector shapes (S17). Glyphs are images.
6. A pressed state on tap.

Fallback ladder for the agent layer, taken in order if a spike fails:

| Level | Agent layer | Cost |
|---|---|---|
| L0 (target) | Five slots, rows styled by a kind number | none |
| L1 | P0 packing: alert rows only, free slots empty, filled glyphs in ambient | No quiet rows, no hollow diamond, plain NO LINK row |
| L2 | The wear app renders each row as an image with an ambient variant; the face only places them (S10) | No ticking age without a refresh. Image scaling quality is a SPIKE |
| L3 | Stock face plus the wear app's text complication, an ongoing-activity indicator (S27) and the Tile | No custom face |

## 9. Mockup frames

Drawn (all in `mockups/`, 456 x 456 round, D20 palette):

| Frame | File | Shows |
|---|---|---|
| F3b | `F3b-stack-harness.svg` | The approved interactive face (reference, not redrawn) |
| W1 | `W1-face-ambient.svg` | Face in ambient, same fleet |
| W2 | `W2-session-list.svg` | Session list, three alert rows and one quiet row peeking |
| W3 | `W3-session-messages.svg` | Messages as the screen opens: newest message, approval ask, pinned bar |
| W3 strip | `W3-session-messages-strip.svg` | The whole thread unrolled (not a screen): 4 messages, one expanded, ask, bar |
| W4 | `W4-messages-ambient-or-offline.svg` | Messages offline, 15 minutes later (the offline half of the name; ambient is specified in 6.3 rule 6 and not drawn) |
| Sheet | `W1-W4.html`, `W1-W4.png` | All of the above side by side, plus a half-scale row |

Generators: `design/generators/gen_w.py` (W1-W4), with `gen_f2.py` (palette, helpers, F2-F4) and `gen_f3b.py` (F3b) beside it. It reuses their palette and helpers without rewriting their outputs, has no clock or randomness, and measures the lit-pixel ratio with `python gen_w.py --lit <png>`. Outputs go to `design/mockups/`.

Not drawn yet, in the order they would settle open decisions: calm face with quiet rows (decision 11); face with larger line 2 and outline tags (decision 12); NO LINK loud and quiet; "+N more"; reply screen; Tile; 41 mm check. The v0.1 frame list (F1 to F12, T1, T2, L1, D1, D2, R1, R2, N1) belongs to the old face and is retired.

## 10. Open decisions for the human

Decisions 1 to 10 are from v0.1, with their state today. 11 onward are new; each has a default already written into this spec.

| # | Decision | State or default | Alternative |
|---|---|---|---|
| 1 | Urgency order | Decided: D1 | |
| 2 | Reply safety | Open. Default: every reply waits out a 3 s undo window; voice and keyboard also need an explicit Send | Confirm dialog for approvals, or instant send |
| 3 | No-link alerting | Open. Default: face, Tile and list only | Notify after N minutes without link |
| 4 | Health stat | Decided: D21 shows heart rate and battery | |
| 5 | Watch and wrist | Decided: D16 | |
| 6 | Session titles on the face | Decided: D23 puts the session label on each row | |
| 7 | Typeface | Reopened by D21: see decision 14 | |
| 8 | Face rendering route | Decided: D3 and D22; K1 picks the carriage (8.1) | |
| 9 | Distinct haptics | Decided: D8 (default buzz in v1, patterns in v1.1) | |
| 10 | Face slots | Decided: D21 and D22 (five fixed slots) | |
| 11 | What fills free row slots | `done`, then `working` sessions as quiet rows (dim, no pill); "ALL QUIET" when there is nothing to show | Leave free slots empty (what P0 does); or quiet rows only when there is no alert at all |
| 12 | Size and style of row line 2 | Raise the tag text to 14 px and draw the tag as an outline (cyan text on black, 12:1) as in W1; raise the state word to 15 px. Tag widths become 74 / 64 / 120, height 20; the worst line still fits | Keep F3b as approved (11 px at 3.6:1, 13 px) |
| 13 | One word per state everywhere | NEEDS YOU, SILENT, ERROR, DONE, WORKING, IDLE on face, list, Tile and notifications | Keep "Needs input" and "Stalled" off the face |
| 14 | Face typeface | System sans via `SYNC_TO_DEVICE` (what P0 runs). Retires JetBrains Mono NL | Bundle Roboto to pin the look F3b was approved in |
| 15 | Two sessions with the same folder and harness | Numeric suffix on the later one: "seed 2" | Show the first words of the prompt instead |
| 16 | Message text in ambient | Hidden; outlines and the ask kind stay | Keep the text, dimmed |
| 17 | Message body size | 24 px (12 sp), 3 lines collapsed | 28 px (14 sp), 2 lines collapsed when an ask is open |
| 18 | Pinned bar for approvals | Three segments: Deny, phone, Approve | Two segments (Deny, Approve) and "Open on phone" as the last thread item |
| 19 | Ring thickness as a second cue | Keep 5 px for all classes until the wrist test | ALERT segments 8 px |
| 20 | Alert visibility at arm's length | Keep F3b as approved until the wrist test | 1.5 px pink outline on alert pills (as in W1) and a 24 px glyph |

## 11. Unverified items and method notes

U1 to U23 keep their v0.1 numbers.

| # | Item | Status |
|---|---|---|
| U1 | Panel resolution 408 / 456 px | One carrier spec page (S1). P0 emulator is 456 px |
| U2 | Density and dp size | 320 ppi from spec snippets; 2.0 density and 228 dp are inferred. Read them from the watch over adb |
| U3 | Bezel width | No figure found |
| U4 | System overlays on the face | Bottom icon documented (S27) and seen in P0 (2.1). Top status area not documented. F3b draws in both zones |
| U5 | Burn-in shifting of WFF faces | Documented for apps only (S24) |
| U6 | Timelines and time-dependent text in the WFF renderer | Documented for data sources (S25). P0 uses both on the emulator |
| U7 | Expressions mixing clock and complication sources | No longer needed: ages come from time-dependent text |
| U8 | Real push-to-face latency, interactive and ambient | Not measured |
| U9 | Heart-rate tag on Pixel Watch 3 | Forum reports only (S37). P0 emulator shows "--" |
| U10 | Weight selection for a bundled font family | Only matters if decision 14 flips to a bundled font |
| U11 | Custom vibration patterns on Pixel Watch | API documented (S31); device behaviour not confirmed |
| U12 | Tile update rate limits; exact Material 3 tile component names | Not confirmed |
| U13 | First-run consent for a slot bound to a third-party source | Not found |
| U14 | Low-bit ambient on Pixel Watch 3 | Assumed not required |
| U15 | Ambient refresh cadence for WFF faces | Once per minute is stated for apps (S24) only |
| U16 | Legibility thresholds | The 8′ floor is a working figure, not a cited standard |
| U17 | Ambient pixel figures | Measured on the mockup render (section 4): Edge rasterization at 1x with a desktop font, not the watch renderer |
| U18 | Colour vision | Not simulated for the D20 palette (v0.1 simulated its own). 2.7 rule 5 gives lightness figures only |
| U19 | Font metrics | Cap height 0.71 em and x-height 0.53 em are measured from Roboto; the watch font may differ |
| U20 | Wear Material 3 numeric type scale | Not retrieved. App text sizes are given in px and sp here |
| U21 | Visual check | Mockup sheet and P0 emulator captures only. Nothing on the wrist |
| U22 | Technical spec | Revision 3 of the same date, with the message history this spec relies on (4.6) |
| U23 | Tile fit | Two 48 dp rows plus edge button is a standard layout (S28); exact heights not retrieved |
| U24 | System font on the watch | Roboto or Google Sans. Mockups are Roboto Bold with Segoe UI Black tags |
| U25 | Row tap bands of 32 dp | Usability not tested |
| U26 | Hollow time through the `Outline` decoration with a transparent fill | Not shown in the docs |
| U27 | Recolouring single weighted elements in ambient; transparent element colours | Not shown in the docs. P0 uses an "empty" colour on the emulator |
| U28 | A three-segment custom bar in the scaffold's bottom slot, and its 42 dp middle target | The slot is documented for one edge button (S42) |
| U29 | 24 px message body on the wrist | Not tested |
| U30 | How long an app screen stays up in ambient before the face returns on this watch | Stated in general terms (S24) |
| U31 | Wording for ages under one minute | The short single-unit style shows minutes, hours, days (S41); "now" not confirmed |
| U32 | Lit-pixel threshold | 6% of full scale per channel, chosen here; the platform's exact rule is not published in the sources read |
| U33 | Exact position of the bottom system icon on the watch | Read off one P0 emulator capture |

## 12. Sources

S1 to S39 as accessed for v0.1 on 2026-12-18; S10 and S24 re-read and S40 to S43 added the same day for this revision.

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
| S10 | https://developer.android.com/reference/wear-os/wff/complication/complication and https://developer.android.com/training/wearables/wff/complication/complication |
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
| S33 | https://github.com/JetBrains/JetBrainsMono (v0.1 face font, retired) |
| S34 | https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html |
| S35 | https://www.w3.org/TR/WCAG22/ |
| S36 | https://developer.android.com/reference/wear-os/wff/user-configuration/user-configurations |
| S37 | https://forum.developer.samsung.com/t/pixel-watch-3-hr-tag-expression-issues/34509 and https://forum.developer.samsung.com/t/hr-tag-on-pw3/37472 (search summaries only, pages not opened) |
| S38 | https://9to5google.com/2022/10/20/pixel-watch-screen-burn-in/ (search summary only, page not opened) |
| S39 | https://www.fhwa.dot.gov/publications/research/safety/98057/ch03.cfm (search summary only, connection refused when opened) |
| S40 | https://developer.android.com/training/wearables/wff/group/part/draw/style/weighted-stroke |
| S41 | https://developer.android.com/reference/kotlin/androidx/wear/watchface/complications/data/TimeDifferenceStyle |
| S42 | https://developer.android.com/reference/kotlin/androidx/wear/compose/material3/ScreenScaffold.composable |
| S43 | https://developer.android.com/training/wearables/data/data-items and https://developer.android.com/training/wearables/data/messages |

Local evidence: `android/face/src/main/res/raw/watchface.xml` and `android/screens/face-interactive.png`, `face-ambient.png`, `session-list.png`, `session-messages.png` (P0, read on 2026-12-18; the other captures in that folder were not reviewed).

## 13. Differences from the technical spec and from the P0 prototype

Technical spec (revision 3): the message history, its fetch path and the stale rows of its section 5.4 were aligned with this spec in the same pass. Open requests:

1. Give the face a row kind it can branch on (8.1). Without it the face stays at level L1.
2. Always send six ring elements, with a transparent colour for an empty berth.
3. Leave room for the 12-character state word "MAY NEED YOU" in the row packing.
4. Send the working count to the summary slot as a number if the dots are wanted.
5. Decide the duplicate-label rule (decision 15) in the relay, since the label is made there.

P0 prototype captures (made before this revision), where they differ from this spec:

| Surface | P0 | This spec |
|---|---|---|
| Face, free slots | Empty | Quiet rows (decision 11) |
| Face, summary | Text only | Dots plus text |
| Face, ambient | Fills hidden, everything else dimmed by alpha, solid time, filled glyphs | W1: outline pills and tags, hollow time, outline glyphs, ring moved in |
| Face, NO LINK | Row 1 "NO LINK" in a pill, summary "NO LINK" | Dashed banner with age and last sync, summary empty |
| List title | "3 need you" | "3 NEED YOU · 6 SESSIONS" |
| Messages, user bubble | Dim pink fill, pink "YOU" | Outline, no fill: pink stays reserved for the ask |
| Messages, time | Relative age in the role line ("CLAUDE · 8m") | Absolute time on the right |
| Messages, ask and actions | Not seen in the capture reviewed | Ask card as the last item, actions pinned (6.3) |

## 14. Superseded from v0.1

The full v0.1 text is in `docs/visual-spec-v0.1.md`.

| v0.1 | What it said | Replaced by |
|---|---|---|
| 0, state table | Classes ATTENTION, NOTICE, CLEAR; words NEEDS INPUT, STALLED | Classes ALERT, WORKING, QUIET; words of section 0 (D21 as drawn, decision 13) |
| 0, harness monograms | CX, CL, AG on the face | Names spelled out (D23) |
| 1 rule 4 | Warm hues belong to ATTENTION only | D20 has no warm hue. Alert = bright row with a pink glyph (section 1 rules 2 and 3) |
| 1 rule 5 | Size means how much it needs you | All rows are one size; order and brightness carry urgency |
| 1, legibility table | 20′ at 65 cm for the hero glyph and count | No arm's-length text besides the time (section 1 rule 8, decision 20) |
| 2.2 | 12 px rim margin, 18 px ring band, echo track | 5 px ring at r 220 as approved; ambient ring at r 215 |
| 2.3 | Date 26 px, time 96 px, three hero lines, utility row with steps | F3b geometry (2.3); heart rate and battery (D21) |
| 2.4 | Six berth styles by thickness and dash texture; ghost rails for no link; echo arc for overflow | Three class colours on a 5 px ring; no ring when NO LINK; no echo arc |
| 2.5 | Hero block: one large glyph, count, label, meta; titles never on the face | Three rows with label, age, tag and state word (D21, D23) |
| 2.6 | JetBrains Mono NL, bundled | System sans (decision 14) |
| 2.7 | White and grey inks; yellow, orange, vermilion, teal, blue state tokens (D2); harness tints; colour-vision ΔE table | D20 palette |
| 2.8 | "?" and "!" knocked out of large glyphs; steps icon | Plain glyphs at 18 px; no steps |
| 3 | Ring carries the whole queue, the hero its head; hero count capped at "9+" | Rows carry the alerts, "+N more" the rest |
| 4 | Rails per berth, Light 300 time, measured with a proxy font | Section 4, measured on the W1 render |
| 5 | One tap target (hero) | Three row targets and a bottom band |
| 6.1, 6.2 | State tokens and 20% tints; monogram chips | D20 styling, harness names |
| 6.3 | Session detail: one last message, buttons under the body | Session messages: thread of 5, ask card, pinned bar |
| 7 | M3 working bead; M2 on the hero glyph | Section 7 |
| 8.1 | Two slots, one packed octal number | Five slots, per-row data (D22) |
| 8.3 | Ladder L0 to L3 for ring and hero | Ladder of 8.3 here |
| 9 | Frames F1 to F12, T1, T2, L1, D1, D2, R1, R2, N1; fixture sessions S1 to S12 | Section 9 here; sample fleet of section 0 |
| 10 #4, #6, #7, #10 | Steps by default; no titles on the face; JetBrains Mono; two slots | D21, D23, decision 14, D22 |
| 13 | Ten differences from the technical draft | All settled by D1 to D10 or by this revision |
