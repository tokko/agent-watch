# agent-watch

A Wear OS watch face and watch app (built for a Pixel Watch 3 on Wear OS 6) plus a small relay on the PC that show the state of parallel AI coding-agent sessions: Claude Code, Codex CLI and Antigravity (`agy`). One glance at the wrist tells you which session needs you, which went silent (stalled), which errored and which finished. You can answer from the watch by voice, keyboard, Approve / Deny or by opening the session on the phone. Updates arrive as Firebase Cloud Messaging pushes, so the watch holds no connection between events; a Firebase Realtime Database path keyed by a secret holds the snapshot and the reply inbox. It is a single-user tool with deliberately minimal security.

<p>
  <img src="apps/android/screens/face-interactive.png" alt="Watch face: three attention rows (needs you, silent, error) under the time" width="240">
  <img src="apps/android/screens/session-list.png" alt="Session list on the watch" width="240">
  <img src="apps/android/screens/session-messages.png" alt="Session messages with the Deny / phone / Approve bar" width="240">
</p>

Screenshots are from the Wear OS 6 emulator with simulated sessions.

## Features

- **Watch face (Watch Face Format v4).** Time, date, heart rate and battery, plus up to three attention rows in urgency order (`needs_input` > `stalled` > `error` > `done`), a "N working · N done" line and a thin six-segment rim ring. Each row shows the project name, the harness spelled out (CLAUDE / CODEX / ANTIGRAVITY), a state word and its age. Ambient mode uses outlines.
- **Stall detection that tolerates long tasks.** A session is `stalled` only when there has been no progress signal of any kind (hook events, transcript growth, CPU use of the tool's process tree) for 10 minutes by default. A one-hour build that keeps burning CPU stays `working`. A killed agent process becomes `error`.
- **Notifications on the watch** for needs input, stalled, error and done, with Approve, Deny, Reply (voice or keyboard) and Snooze actions.
- **Watch app.** Session list, per-session messages (last prompts and replies), the open question pinned at the bottom with a Deny / open-on-phone / Approve bar, option buttons for multiple-choice questions, voice and keyboard replies.
- **Replies reach the agent.** Approvals answer the agent's held permission hook; text replies to a finished session resume it headlessly (`claude -p --resume`, `codex exec resume`, `agy --conversation`).
- **Phone app.** A session screen (`agentwatch://s/<id>`) with the recent messages and the same reply actions, used as the "open on phone" target.
- **Battery-friendly delivery.** No always-on socket: the watch pulls on open, streams only while one of its screens is visible, and runs a verify pull 15 minutes after the last contact (30 when all sessions are idle) to detect a dead link. On the watch emulator, radio-active time over an 8-minute window dropped from 56% (always-on stream) to 0% (push mode).

## How it works

```mermaid
flowchart LR
  subgraph PC["Dev PC"]
    H["Claude Code / Codex / agy<br/>project-scoped hooks"] -->|"hook JSON via hook.js"| R["relay (Node)<br/>127.0.0.1 only"]
    R -->|"hook output: allow / deny / answer"| H
    R -->|"headless resume with the reply text"| H
  end
  subgraph FB["Firebase (Spark plan)"]
    DB[("Realtime Database<br/>aw/SECRET/...")]
    F["Cloud Messaging"]
  end
  R -->|"PUT snapshot, detail, alive_at"| DB
  R -->|"data message: alert / state / pull"| F
  F --> W["Watch: wear app + face"]
  F --> P["Phone: session screen"]
  W -->|"GET snapshot, detail"| DB
  W -->|"PUT inbox entry"| DB
  P -->|"PUT inbox entry"| DB
  DB -->|"inbox stream (SSE)"| R
```

1. Each harness runs `services/relay/hook.js` from its hooks. The shim forwards the hook payload to the relay on localhost and prints the relay's answer. If the relay is down it prints `{}` at once, so an agent is never blocked.
2. The relay keeps a six-state session model (`working`, `needs_input`, `done`, `stalled`, `error`, `idle`), samples process trees for liveness and writes a compact snapshot to the database.
3. On a state change it sends FCM data messages to every registered device: high priority for alerts, normal priority (collapsed) for other visible changes.
4. Replies from the watch or phone are written to `inbox/` in the database. The relay holds one outbound stream on that path, routes each command to the session and writes the outcome to `results/`.

The PC only makes outbound connections. See [docs/architecture.md](docs/architecture.md) for the full picture.

## Repository layout

| Path | Contents |
|---|---|
| [`apps/android/`](apps/android/) | Gradle project: `:wear` (watch app and complication data sources), `:face` (resource-only WFF face), `:phone` (session screen), `:cloud` (shared database client and FCM registration). `screens/` holds emulator screenshots |
| [`services/relay/`](services/relay/) | Node 20+ relay with no npm dependencies, hook shim, harness adapters, simulator, database rules and emulator config |
| [`docs/`](docs/) | Setup guide, architecture, design specs and the decisions log. Start at [docs/README.md](docs/README.md) |
| [`design/`](design/) | Face and screen mockups (SVG / PNG), state and sequence diagrams, a review page |
| [`tools/`](tools/) | `push-smoke.js` (send one test push), `sandbox/` (a scratch project with the hook wiring for all three harnesses and `codex-aw.js`) |

## Quick start (local, no Google account)

This runs everything against the Firebase emulator and Android emulators. Push needs a real Firebase project: see [docs/setup.md](docs/setup.md).

Prerequisites: Windows 11, Node 20+, Firebase CLI (`npm i -g firebase-tools`) with Java 21+ in `JAVA_HOME` (or `AW_JAVA_HOME`), Android SDK with a JDK 17+ for Gradle, a Wear OS 6 emulator and an Android phone emulator.

```powershell
# 1. Config: copy the example and put random values in secret and token
Copy-Item aw.local.example.json aw.local.json
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 2. Database emulator (foreground; second terminal for the rest)
powershell -ExecutionPolicy Bypass -File services\relay\scripts\start-emulator.ps1

# 3. Relay (background, logs to services\relay\relay.log)
powershell -ExecutionPolicy Bypass -File services\relay\scripts\start-relay.ps1

# 4. Build and install (adjust the emulator serials)
cd apps\android
.\gradlew.bat :wear:assembleDebug :face:assembleDebug :phone:assembleDebug
adb -s emulator-5556 install -r wear\build\outputs\apk\debug\wear-debug.apk
adb -s emulator-5556 install -r face\build\outputs\apk\debug\face-debug.apk
adb -s emulator-5554 install -r phone\build\outputs\apk\debug\phone-debug.apk
cd ..\..

# 5. Fake sessions, then open the Agent Watch app on the watch and set the "Agent Watch F3b" face
node services\relay\sim.js --scenario f3b
```

`apps/android/gradle.properties` pins `org.gradle.java.home` to a JDK path on the author's machine; change or remove that line first. Without push, the watch picks up changes when you open the app; [docs/setup.md](docs/setup.md#local-emulator-mode) shows a debug switch for a live stream.

## Status and limits

This is a working prototype, used by its author on one PC. Be clear about what has and has not been checked.

Verified (Windows 11, Wear OS 6 and phone emulators, real harness CLIs):

- Relay state machine with real `claude -p`, `codex exec` and `agy -p` runs: working, done, messages, approvals answered from the database inbox (allow and deny), text replies via headless resume, `stalled` and back, killed process to `error`.
- Watch face, complications, session list, messages and reply screens on the emulator.
- FCM sender against an offline mock (OAuth, message body, priority and size rules).

Not verified:

- **Push delivery end to end.** The FCM path is built but has not delivered to a device yet; that needs the service-account key installed and a run of `tools/push-smoke.js`.
- Any real Pixel Watch hardware: all screenshots and checks are emulator-only. Battery use on a real watch is unmeasured.
- The interactive TUIs of Codex and Antigravity (only `codex exec` and `agy -p` were run), the Codex desktop app, the Antigravity app and IDE.
- Open on phone with a paired phone (the emulators are not paired). Multiple-choice answers against real Claude `AskUserQuestion`.

Known limits:

- **No presence detection.** The relay assumes you are away, so Claude and Codex permission prompts and every Antigravity `run_command` are held for up to 120 s waiting for the watch, which delays the local dialog when you are at the desk. Sending `control away=false` stops this until the relay restarts ([docs/setup.md](docs/setup.md#at-the-desk)).
- **Codex needs trust.** Codex loads project hooks only for a trusted project with trusted hooks. `node tools/sandbox/codex-aw.js` grants both for a single run and sets `AW_RELAY_DIR` (where the Codex hook commands find `hook.js`); plain `codex` reports nothing until you trust the project and its hooks globally in your Codex config and set `AW_RELAY_DIR` to `<repo>\services\relay` ([docs/setup.md](docs/setup.md#codex)).
- Free text to a session that is still running is queued and delivered by resume only after its process exits (expires after 10 minutes). No Claude Channels, no Stop-hook hold.
- Open on phone always targets the phone app's session screen; vendor deep links (claude.ai/code, Antigravity remote) are not built.
- Process liveness uses a PowerShell helper and works on Windows only. Process attribution for Claude needs the native `claude.exe`, not an npm install.
- Not built: Tile, local dashboard, autostart, restart recovery, ntfy fallback, reply-result pushes, a hook installer.
- Security is one shared secret in the database path plus a bearer token on localhost. Anyone who has the secret can read your session text and approve tool calls. Session text passes through Google.

Known issues (open, from the pre-release review; none can approve something you did not approve):

- Sending the same free text twice to a session in the same state (for example "continue", or a retry after a failed resume) is treated as a duplicate, and the second send does not run.
- A second queued free-text reply to a session replaces the first; the first stays `queued` and is never delivered.
- A late, older snapshot can clear a pending approval notification on the watch. The approval stays visible in the app.
- Narrow races: a reply result can be rewritten to `queued` after it expired, and a manual retry after a state change can send a reply twice.

## Documentation

- [docs/setup.md](docs/setup.md): full setup from zero, including your own Firebase project and hook wiring.
- [docs/architecture.md](docs/architecture.md): components, data flow, database paths, pushes, state machine, reply ladder, battery.
- [docs/README.md](docs/README.md): index of all docs, including the historic design specs.
- [CONTRIBUTING.md](CONTRIBUTING.md): building and checks.

## License

License: not yet chosen.
