# Agent Watch — product brief (from the human, 2026-12-18)

## The ask (human's words, lightly edited)
"An agentic clock face for my Google Pixel Watch 3. I routinely use Codex, Claude Code and
Antigravity in parallel sessions and they don't reliably notify me when things finish or need
my input. I want to be notified and reply with voice, on-board keyboard or a link to open on
phone. I want a quick overview as well as the usual watch stuff. I primarily want to be able to
see at a glance if anything stalled. Minimal security stuff, it will just be me using it."

## Hard requirements
1. Primary job: **at-a-glance stall detection** on the watch face itself.
2. Notifications when a session **finishes** or **needs input/approval**.
3. Reply three ways: **voice**, **on-watch keyboard**, **"open on phone"** link/handoff.
4. Quick overview of all live sessions across **Codex, Claude Code, Antigravity**.
5. Still a real watch face: time, date, battery, steps/heart rate, etc.
6. Single user. Minimal security: no signing ceremony, no E2E crypto, no pairing word lists.
   A shared secret / private network is plenty.

## Shared vocabulary (both specs MUST use these exact state names)
Session states: `working`, `needs_input`, `done`, `stalled`, `error`, `idle`.
- `stalled` = was `working` but no heartbeat/event for longer than a threshold (configurable).
- `needs_input` = agent is blocked on the human (question or approval).
Harness ids: `codex`, `claude`, `antigravity`.

## Hardware / platform facts to VERIFY (do not trust blindly; research current state, Dec 2026)
- Pixel Watch 3, 41 mm and 45 mm variants, round AMOLED; resolutions (believed 384x384 / 456x456 — verify).
- Wear OS version on PW3 today; Watch Face Format (WFF) requirement vs legacy code-based faces
  (Google moved Play to WFF-only; check whether sideloaded legacy faces still run).
- WFF cannot run arbitrary code, so live data likely comes via **complications from our own
  data-source app**, plus rich **notifications** (RemoteInput for voice/keyboard), a **Tile**,
  and possibly an Ongoing Activity. Verify what WFF supports (custom complication types,
  ranged/goal values, colors per state, tap actions, AOD/ambient rules, update rate limits).

## Prior art
None. The human's earlier `codex-watch` project failed; disregard it entirely (human, 2026-12-18).

## Machine context
Windows 11 dev PC runs the agents (Claude Code desktop app + CLI, Codex CLI, Antigravity `agy`).
Android phone paired with the Pixel Watch 3. User is an experienced Android/Kotlin/Compose dev.
