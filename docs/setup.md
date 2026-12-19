# Setup from zero

This guide sets up agent-watch for one person on one Windows PC: a Firebase project of your own, the relay, the three Android apps and the hooks in each agent harness. All paths are relative to the repository root unless stated otherwise. Commands are PowerShell.

There are two ways to run it:

| Mode | Database | Push | Devices | Google account |
|---|---|---|---|---|
| [Local emulator mode](#local-emulator-mode) | Firebase Local Emulator Suite on the PC | none (pull on open, optional debug stream) | Android emulators only | not needed |
| [Firebase mode](#firebase-project) | your own Firebase Realtime Database | FCM | emulators or real phone and watch | needed |

Local emulator mode is the quickest way to see the face and the screens. Real devices need Firebase mode, because the apps only allow cleartext traffic to the emulator host address `10.0.2.2`.

## Prerequisites

| Tool | Version | Used for |
|---|---|---|
| Windows 11 | | The relay's process sampler (stall and exit detection) uses a PowerShell helper and Win32 APIs |
| Node.js | 20 or newer (tested on 24) | Relay, hook shim, simulator, checks. No `npm install` needed |
| Firebase CLI | `npm i -g firebase-tools` | Database emulator and deploying the database rules |
| Java | 21 or newer | Firebase database emulator only. `start-emulator.ps1` uses `JAVA_HOME` (or `AW_JAVA_HOME` if set, e.g. `<Android Studio>\jbr`) and stops with an error if it is missing or older than 21 |
| Android SDK + JDK 17 or newer | Android Studio or command-line tools | Building the apps (AGP 9.5, compile SDK 36) |
| A Wear OS 6 watch or emulator | API 36 | The face needs Wear OS 6 (WFF v4). The watch app runs on API 30+ |
| An Android phone or emulator | with Google Play services | Phone session screen ("open on phone") |
| At least one harness | Claude Code, Codex CLI, Antigravity CLI (`agy`) | The sessions you want to watch |

Gradle note: Gradle runs on the JDK in `JAVA_HOME` (17 or newer). To pin a different JDK for your machine only, set `org.gradle.java.home=<path to JDK 17+>` in your per-user `~/.gradle/gradle.properties` (note: that applies to every Gradle project of that user), never in the committed `apps/android/gradle.properties`. Gradle also needs the SDK location, either from `apps/android/local.properties` (`sdk.dir=...`, written by Android Studio) or from `ANDROID_HOME`.

Emulators used during development:

| Role | System image |
|---|---|
| Watch | `system-images;android-36;android-wear-signed;x86_64` (Wear OS 6, large round) |
| Phone | `system-images;android-35;google_apis;x86_64` |

Create them in Android Studio's Device Manager. The emulators do not need to be paired with each other.

## Config file: `aw.local.json`

The relay, the hook shim, the simulator, the smoke test and the Android build all read `aw.local.json` at the repository root. It is git-ignored. Start from the example:

```powershell
Copy-Item aw.local.example.json aw.local.json
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # run twice: secret and token
```

| Field | Required | Meaning |
|---|---|---|
| `secret` | yes | Random path segment. All data lives under `aw/<secret>/` in the database, and the rules only allow access under such a segment. Treat it like a password |
| `token` | yes | Bearer token between the hook shim and the relay on localhost |
| `db` | yes | Database base URL. Emulator: `http://127.0.0.1:9000`. Firebase: `https://<your-project-id>-default-rtdb.<region>.firebasedatabase.app` (or `https://<your-project-id>-default-rtdb.firebaseio.com` for a US database). Copy it from the Realtime Database page in the Firebase console |
| `ns` | yes | Database namespace, sent as `?ns=`. Emulator: `demo-agentwatch`. Firebase: the database name, usually `<your-project-id>-default-rtdb` |
| `port` | no | Relay port on `127.0.0.1`. Default 8765 |
| `fcm_service_account` | no | Path to the service-account key for sending pushes. Default `%USERPROFILE%\.agentwatch\service-account.json`. Must be outside the repository. Without a key the relay logs `push: off (...)` once and runs without push |

The Android build copies `secret`, `db` and `ns` into the apps at build time (`127.0.0.1` and `localhost` are rewritten to `10.0.2.2` for Android emulators). After changing any of them, rebuild and reinstall the apps.

## Local emulator mode

1. Fill in `secret` and `token` in `aw.local.json` and keep the emulator values for `db` and `ns`.
2. Start the database emulator (foreground, keep the terminal open). It listens on `0.0.0.0:9000` with project `demo-agentwatch`, applies `services/relay/database.rules.json` and needs no Google login. The first run downloads the emulator.
   ```powershell
   powershell -ExecutionPolicy Bypass -File services\relay\scripts\start-emulator.ps1
   ```
3. [Run the relay](#running-the-relay), [build and install the apps](#building-and-installing-the-apps), [set the face](#setting-the-face).
4. Without push, the watch reads the database when you open the Agent Watch app and keeps a live stream only while one of its screens is visible. For a demo where the face follows changes without opening the app, debug builds have an always-on stream (a foreground service, off by default):
   ```powershell
   adb -s <watch> shell am broadcast -n dev.agentwatch/.DebugReceiver -a dev.agentwatch.debug.SSE --ez on true
   ```
   Then open the app once. Use `--ez on false` to turn it off. The same receiver can fake a push to test notifications without FCM:
   ```powershell
   adb -s <watch> shell am broadcast -n dev.agentwatch/.DebugReceiver -a dev.agentwatch.debug.PUSH --es t alert --es session_id <session-id> --es kind needs_input --es title "Test" --es body "Hello"
   ```

## Firebase project

Everything fits in the free Spark plan. Steps in the [Firebase console](https://console.firebase.google.com/):

1. **Create a project** (Spark plan). Analytics is not needed. Below, `<your-project-id>` is its id.
2. **Create a Realtime Database** (Build > Realtime Database > Create database). Pick a region and start in **locked mode**. Note the database URL; it goes into `db`, and its first host label (for example `<your-project-id>-default-rtdb`) into `ns`.
3. **Deploy the rules.** `services/relay/database.rules.json` denies everything except reads and writes under `aw/<any segment>`, so only someone who knows the secret can reach the data. Deploy it with the production config (the plain `firebase.json` is the emulator config):
   ```powershell
   firebase login
   cd services\relay
   firebase deploy --only database --project <your-project-id> --config firebase.prod.json
   cd ..\..
   ```
   Pasting the same JSON into the console's Rules tab works too.
4. **Register the Android app** (Project settings > General > Add app > Android) with package name `dev.agentwatch`. The watch app and the phone app share this id; the face (`dev.agentwatch.face`) has no code and needs no entry. Download `google-services.json` and save it as `apps/android/google-services.json` (git-ignored). `apps/android/google-services.json.example` shows the expected shape. The `:cloud` module reads the file directly; no Google Services Gradle plugin is involved. Without the file the apps build and run without push.
5. **Create a service-account key** (Project settings > Service accounts > Generate new private key). Save it **outside the repository**, by default as `%USERPROFILE%\.agentwatch\service-account.json`, or set `fcm_service_account` in `aw.local.json`. This key can send pushes and read and write the whole database; never commit it (`service-account*.json` is git-ignored as a safety net only).
6. **Point the config at the database:** set `db` and `ns` in `aw.local.json` to the values from step 2, keep your `secret` and `token`.
7. Restart the relay, then rebuild and reinstall the apps. Each app registers its FCM token under `devices/` in the new database on start.

## Building and installing the apps

Three APKs: `:wear` (watch app and complication data sources), `:face` (the watch face) and `:phone` (session screen).

```powershell
cd apps\android
.\gradlew.bat :wear:assembleDebug :face:assembleDebug :phone:assembleDebug
adb devices                                     # find the serials
adb -s <watch> install -r wear\build\outputs\apk\debug\wear-debug.apk
adb -s <watch> install -r face\build\outputs\apk\debug\face-debug.apk
adb -s <phone> install -r phone\build\outputs\apk\debug\phone-debug.apk
cd ..\..
```

For a physical watch, enable Developer options (Settings > System > About > tap Build number seven times), turn on ADB debugging and Wireless debugging, then `adb pair <ip>:<pair-port>` and `adb connect <ip>:<port>`. Wireless debugging ports change on reconnect.

Open the Agent Watch app on the watch once: it asks for notification permission, registers for push and reads the current snapshot. Open the phone app once to register it too.

## Setting the face

Long-press the current watch face, swipe to the end of the list, add **Agent Watch F3b** and select it. Its row, summary and ring slots default to the watch app's complication data sources, so no manual complication setup is needed. If the rows stay empty, open the Agent Watch app once and return to the face.

Four more slots are yours to fill (long-press the face > Customize): two round ones beside the time (meant for weather and a timer) and two small ones beside the summary line (an app shortcut such as WhatsApp, and a spare). Each takes short text, a ranged value, an icon or an image.

## Wiring the hooks

Hooks are always project-scoped: agent-watch never writes to `%USERPROFILE%\.claude`, `%USERPROFILE%\.codex` or `%USERPROFILE%\.gemini`. Only sessions started in a wired project report to the relay.

Every hook runs the same shim: `node "<repo>/services/relay/hook.js" <harness>`, where `<repo>` is the absolute path of your checkout (forward slashes work). The shim reads `aw.local.json` for the port and token. Only permission hooks (and Antigravity `PreToolUse`) wait for an answer; every other event returns within 2 s, and if the relay is not running the shim prints `{}` at once.

`tools/sandbox/` is a scratch project with the wiring for all three harnesses. The committed `.codex/hooks.json` and `.agents/hooks.json` there contain the absolute path of the author's checkout: replace it with yours before use. To watch your own projects, copy the files into each project's root and adjust the path the same way.

Timeouts: a held permission request waits up to `AW_HOLD_S` (default 120 s) and the shim gives up 15 s after that. The hook timeout of the holding events must be larger (the examples use 300 s for Claude and 150 s for Codex and Antigravity).

### Claude Code

File: `<project>/.claude/settings.local.json` (Claude Code's per-project local settings, git-ignored by default). It is not committed in `tools/sandbox/`; create it with this content:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "PostToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "PostToolUseFailure": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "PermissionRequest": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 300 }] }],
    "PermissionDenied": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "SubagentStart": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "Elicitation": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "StopFailure": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "node \"<repo>/services/relay/hook.js\" claude", "timeout": 10 }] }]
  }
}
```

Liveness (stall and exit detection beyond hook events) needs the native `claude.exe`. With an npm install the relay cannot find the harness process and the session is marked `blind`.

### Codex

File: `<project>/.codex/hooks.json`. Copy `tools/sandbox/.codex/hooks.json` (12 events, each running `node "$AW_RELAY_DIR/hook.js" codex`). Codex runs hook commands under PowerShell in the session's working directory, so the path comes from the `AW_RELAY_DIR` environment variable (`<repo>\services\relay`). `codex-aw.js` and the relay's resume replies set it; for plain `codex`, set it in your user environment.

Codex loads project hooks only for a **trusted project with trusted hooks**; otherwise they are skipped without a message. Two ways to get there:

- **Per run, nothing stored.** `node tools/sandbox/codex-aw.js` starts Codex (`codex.js` found on `PATH`) with `-c projects.<repo root>.trust_level="trusted"`, `--dangerously-bypass-hook-trust` and `AW_RELAY_DIR` set, then passes your arguments on:
  ```powershell
  cd tools\sandbox
  node codex-aw.js exec "say hi"
  ```
  For another project, copy the script and change the trusted path to that project's root.
- **Global trust, for plain `codex`, the TUI and the desktop app.** Trust is stored in your global Codex config and state, so this is your call. Trust the project (an entry in `%USERPROFILE%\.codex\config.toml` of the form `[projects.'<project path>']` with `trust_level = "trusted"`, which also enables any other project config and MCP servers in it), then run `/hooks` in the Codex TUI from that project and trust the agent-watch hooks. Trust is tied to each hook's hash: re-trust after editing `hooks.json`. The author has not done this; until then plain `codex` sessions report nothing.

Approvals reach the watch only when Codex would actually ask, for example with `approval_policy="on-request"`.

### Antigravity

File: `<project>/.agents/hooks.json` (workspace hooks). Copy `tools/sandbox/.agents/hooks.json` (6 events under an `agent-watch` key, each running `node "<repo>/services/relay/hook.js" antigravity`) and fix the path. The CLI loads workspace hooks without a trust step.

Antigravity has no approval event. The relay holds `PreToolUse` for `run_command` and answers `auto_approve` or `deny` from the watch. This applies to **every** `run_command`, including ones your policy would allow, so see [At the desk](#at-the-desk).

## Running the relay

```powershell
# background, logs to services\relay\relay.log and relay.err.log
powershell -ExecutionPolicy Bypass -File services\relay\scripts\start-relay.ps1 [-StallAfterS 600] [-HoldS 120]

# or foreground
node services\relay\relay.js
```

The relay listens on `127.0.0.1:<port>` only. Its first log lines say which database it uses, whether push is on (`push: FCM HTTP v1, project ...` or `push: off (...)`) and whether the process sampler is ready. Stop it with Ctrl+C in the foreground, or by killing the PID that `start-relay.ps1` prints. A clean stop writes `alive_at: 0`, which the devices show as NO LINK at their next verify pull.

Environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `AW_STALL_AFTER_S` | 600 | Seconds without any progress signal before `working` becomes `stalled` |
| `AW_HOLD_S` | 120 | How long a permission hook is held for an answer from the watch (also read by `hook.js`) |
| `AW_DONE_TTL_S` | 1800 | `done` and `error` fall back to `idle` after this |
| `AW_APPROVAL_SUSPECT_S` | 45 | Antigravity: a command tool with no progress for this long is shown as "may need you" |
| `AW_RESUME_MODEL` | none | `--model` for Claude resume replies |
| `AW_CODEX_MODEL`, `AW_AGY_MODEL` | the session's own model | `--model` for Codex and Antigravity resume replies |
| `AW_CODEX_JS`, `AW_AGY_EXE` | found on `PATH` | Codex's `codex.js` (run with node) and `agy.exe`, for resume replies |
| `AW_RESUME_WAIT_S` | 120 | Only one resume runs per session at a time; a reply queued behind a resume that has not reported back within this fails instead of starting a second one |
| `AW_PORT` | `port` from `aw.local.json` | Relay port |

The relay does not start itself at logon. Run the script from a logon task if you want that.

### At the desk

The relay has no presence detection: it assumes you are away, so held permission prompts (and every Antigravity `run_command`) wait up to `AW_HOLD_S` for the watch before the harness falls back to its own dialog or policy. To switch holds off until the next relay restart, write a `control` command to the inbox (use your own `db`, `secret` and `ns`):

```powershell
curl.exe -X PUT "<db>/aw/<secret>/inbox/desk.json?ns=<ns>" -d "{\"type\":\"control\",\"reply_id\":\"desk-1\",\"op\":\"away\",\"value\":false}"
```

Use a new `reply_id` each time; the relay ignores ids it has already handled within the last hour. `"value": true` turns holds back on.

## Smoke test

1. **Relay check, offline.** `node services/relay/test/transport.check.js` should print three `ok` lines.
2. **Data path.** With the relay running, inject six fake sessions in the layout of the face mockup, open the watch app and look at the face:
   ```powershell
   node services\relay\sim.js --scenario f3b      # static sessions
   node services\relay\sim.js                     # or: walk codex and antigravity sessions through every state
   node services\relay\sim.js --clear             # remove the static sessions
   ```
3. **Read the database directly.** Emulator: `curl.exe "http://127.0.0.1:9000/aw/<secret>/snapshot.json?ns=demo-agentwatch"`. Firebase: `curl.exe "<db>/aw/<secret>/snapshot.json"`. Other paths: `alive_at`, `devices`, `detail/<session-id>`, `results`.
4. **Push (Firebase mode).** After both apps have been opened once:
   ```powershell
   node tools\push-smoke.js
   ```
   It checks the service-account key, lists the tokens under `devices/` and sends one high-priority test alert to each. Exit code 0 means FCM accepted every send; then check that the watch shows "Agent Watch push test".
5. **A real session.** From a wired project, for example `tools/sandbox`:
   ```powershell
   cd tools\sandbox
   claude -p "list the files here"      # or: node codex-aw.js exec "say hi"   or: agy -p "say hi"
   ```
   The session should appear as working, then done, with the prompt and reply on the watch's messages screen.
6. **A reply without the watch.** `sim.js` can write to the inbox the way the watch does:
   ```powershell
   node services\relay\sim.js --approve <session-id> [--deny | --choice <label>]
   ```
