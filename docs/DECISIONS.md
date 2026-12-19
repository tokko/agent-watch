# Decisions log

Overrides `visual-spec.md` and `technical-spec.md` where they disagree. Owner in brackets.
Defaults marked (default) are reversible orchestrator calls, pending the human's word.

| # | Topic | Decision | Owner |
|---|---|---|---|
| D1 | Urgency order (everywhere) | `needs_input` > `stalled` > `error` > `done` > `working` > `idle` | orchestrator (default), human may flip stalled first |
| D2 | State colours | visual-spec 2.7 tokens; tech-spec red/green/amber pips dropped (colour-blind fail) | orchestrator |
| D3 | Face agent layer | WFF-drawn ring + hero from numeric codes is primary; bitmap pips from the data source is the fallback. Spike K1 tests both | orchestrator |
| D4 | Face slots | Two fixed agent complication slots; time, date, battery, steps native at fixed positions | orchestrator (default) |
| D5 | Harness marks | Two letters: CX (`codex`), CL (`claude`), AG (`antigravity`) | orchestrator |
| D6 | Canvas | 456 units master; 41 mm = 408 px derived | orchestrator |
| D7 | Tile | visual-spec layout (attention strip, two rows, "All N"); Away toggle lives in the session-list footer | orchestrator |
| D8 | Haptics | v1 bridged phone notifications with default buzz; watch-local notifications with distinct patterns in v1.1 | orchestrator (default) |
| D9 | Snapshot contents | Snapshot to the watch carries `lastEventAt` (stalled shows silence age), reply capabilities and ask options | orchestrator |
| D10 | All-idle link | Relay sends a keepalive every 5 min even when all sessions are `idle`, so NO LINK only means a real outage | orchestrator |
| D12 | ~~Phone link when idle~~ | SUPERSEDED by D14 (no always-on WebSocket) | - |
| D13 | ~~ntfy fallback~~ | SUPERSEDED by D14 | - |
| D14 | Transport | No always-on Tailscale. Delivery via Firebase (FCM push + a cloud state/reply store) or a custom ntfy client; PC relay makes outbound connections only. Primary: Firebase (FCM high-priority data + RTDB snapshot/inbox, relay streams inbox outbound). Fallback: custom ntfy client on ntfy.sh. Watch-direct FCM pending spike K12 | human (options), tech-spec rev 2 (pick), 2026-12-18 |
| D15 | Long tasks | Tasks routinely run 1 h+. Silence alone must never mean `stalled`; a long tool run with a live, active process is `working` | human, 2026-12-18 |
| D16 | Device | Pixel Watch 3, 45 mm, left wrist. Ring fills clockwise from 12 as drawn | human, 2026-12-18 |
| D17 | Hero layout | F1b (attention tally) with the fix: count BEFORE glyph (`1◆ 1▲ 1✕`), wider gap between pairs than within, so it stops reading as a formula and groups into 3 pairs | human, 2026-12-18 |
| D18 | Open-on-phone fallback | PREFER a deep link into the harness's own app when one is known (claude.ai/code, antigravity.google.com/r/, ChatGPT app for codex if coverage verified by K8). Otherwise the companion Android app's session screen (tech-spec §6.1). Firebase-hosted web page rejected (secret in URL) | human, 2026-12-18 |
| D19 | Firebase | Accept Firebase project + service-account key on PC, session text through Google | human, 2026-12-18 |
| D11 | Prior art | `codex-watch` failed and is deleted; not a reference | human, 2026-12-18 |
| D20 | Palette | Cyan text/numerals (#5FD8E6), pink rings and alert glyphs (#EE76CC), plum disc fills, black bg; from the human's current face. Supersedes D2 colours. Layout pick pending: F2 offset / F3 stack / F4 radial | human, 2026-12-18 |
| D21 | Face layout | **F3b stack** (`mockups/F3b-stack-harness.svg`): time top, up to 3 attention rows (urgency order D1), "N working · N done" line, HR + battery, thin 6-segment rim ring. Supersedes D4 (two agent slots) and D17 (tally hero) on the face; more than 3 alerts → third row becomes "+N more" | human, 2026-12-18 |
| D22 | Face data | The wear app sends **per-row data from the start**: 3 row slots (glyph state, session label, harness, age) + a summary slot + a ring slot, so any future layout can be pure WFF XML | human, 2026-12-18 |
| D24 | Watch screens | Adopt visual-spec v0.2 W1–W4 (ambient = outlines, list, messages with pinned Deny / phone / Approve bar, offline copy with age) and Fable's defaults visual §10 #11–18 (quiet rows fill empty slots, one state word everywhere, system font, ambient hides message text, 24 px message body, three-segment approval bar, "seed 2" for duplicate labels). Provisional until the human's wrist test | orchestrator default, 2026-12-18 |
| D23 | Harness on face | Each row shows the harness **spelled out** (CLAUDE / CODEX / ANTIGRAVITY) as a tag under the session label; two-letter marks (D5) only where space forces it, since CL and CX are easy to confuse. Session label = `basename(cwd)`, max 12 chars, overridable per session | human, 2026-12-18 |

Open for the human: tech-spec section 10 (Q1-Q9) and visual-spec section 10.
