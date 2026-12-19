# Prototype: what differs from the specs

`docs/technical-spec.md` section 4 is the data contract. `docs/DECISIONS.md` wins over the specs. This file lists only where the build deliberately differs from the specs, so the relay and the Android apps build against the same thing. Setup steps are in [setup.md](setup.md), the current design in [architecture.md](architecture.md).

| Topic | Spec | Build |
|---|---|---|
| Relay | Kotlin/JVM + Ktor, `relay.toml`, local dashboard | **Node 20+**, no dependencies, `services/relay/`. Config in `aw.local.json` at the repository root (git-ignored, template `aw.local.example.json`): `secret`, `token`, `db`, `ns`, optional `port` and `fcm_service_account`. No dashboard |
| Cloud | Real Firebase project (FCM + RTDB) | Either a **real Firebase project** (the author's exists; see setup.md to create yours) or the **Firebase Local Emulator Suite** (Realtime Database only, project and namespace `demo-agentwatch`, `0.0.0.0:9000`, no Google account). Switching is config only: change `db` and `ns`, restart the relay, rebuild and reinstall the apps (they re-register their tokens in the new database) |
| DB URL from the PC | `https://<db-host>/aw/<SECRET>/...` | `<db>/aw/<secret>/<path>.json?ns=<ns>`. Emulator: `http://127.0.0.1:9000`, ns `demo-agentwatch`. Firebase: `https://<your-project-id>-default-rtdb.<region>.firebasedatabase.app`, ns `<your-project-id>-default-rtdb` |
| DB URL from Android | same | Built in from `aw.local.json`. Emulator mode rewrites `127.0.0.1` to `10.0.2.2`; cleartext is allowed for `10.0.2.2` only, so physical devices need the Firebase database |
| Database rules | spec 1.1 item 6 | `services/relay/database.rules.json`; emulator config `firebase.json`, production deploy config `firebase.prod.json` |
| Push | FCM data messages | **Built as spec 4.4** (`alert`, `state`, `pull`; no `result` push, no shutdown push). Relay: `services/relay/lib/transport*.js`, FCM HTTP v1 with a service-account key at `fcm_service_account` (default `%USERPROFILE%\.agentwatch\service-account.json`, never in the repository). No key: logged once, push-less. **End-to-end delivery to a device is not yet verified**; the offline check passes and `tools/push-smoke.js` is the first real test once the key is installed |
| Device sync | v1: phone gateway + Data Layer | **K12 watch-direct.** The watch registers its own FCM token, posts watch-local notifications (Approve / Deny / Reply / Snooze write `inbox/`) and talks to the database directly. No socket between pushes: pull on open, database stream only while a screen is visible and interactive, verify pull by WorkManager (spec 1.3: 15 minutes after the last contact, 30 when all idle) drives NO LINK. Debug builds only: the old always-on stream as a foreground service, off by default (`adb -s <watch> shell am broadcast -n dev.agentwatch/.DebugReceiver -a dev.agentwatch.debug.SSE --ez on true`, then open the app). Measured on the emulator: radio active 56% with the always-on stream, 0% in push mode, over 8 minutes |
| Phone app | FCM receiver, notifications, Data Layer bridge, session screen | Session screen `agentwatch://s/<id>` only. Registers an FCM token to refresh that screen; the watch posts the notifications (`notifier: "watch"`) |
| Firebase client config | `google-services.json` via the Google Services plugin | `apps/android/google-services.json` (git-ignored; template `google-services.json.example`), read by `:cloud`'s Gradle script into the resources `FirebaseInitProvider` needs, no plugin. Missing file: build without push |
| Open on phone | Vendor deep link if known, else phone session screen | Always the phone session screen. The watch calls `RemoteActivityHelper` (fails without a paired phone and shows "phone not connected"). On the unpaired emulators the phone screen is tested by firing the deep link with adb |
| Message history | spec 4.6 | `detail/<session_id>` has `messages`: the last 20 `{ "role": "user" \| "agent", "text": "up to 500 chars", "at": "ISO-8601" }`, oldest first. The watch shows the last 5 |
| Harnesses | claude, codex, antigravity adapters | **All three are real**, through project-scoped hooks: Claude Code (inline in `relay.js`), Codex and Antigravity (`services/relay/adapters/`). Verified with `claude -p`, `codex exec` and `agy -p`; the interactive TUIs are not verified. `services/relay/sim.js` also drives fake sessions through every state |
| Hook transport | Claude HTTP hooks, `curl` command hooks | One Node shim, `services/relay/hook.js <harness>`, for all three harnesses |
| Reply ladder | R1 to R4 | R1 (held permission hook; Antigravity `PreToolUse` for `run_command`), R3 (headless resume after the process exits), R4 (phone screen). No R2 Stop-hook hold, no Claude Channels. Text to a live session is queued until the process exits, else expires after 10 minutes |
| Presence | Windows idle time and lock state | **None.** The relay assumes away, so holds are always on until a `control` command sets `away=false` |
| Stall rule | D15: P1 to P7, 600 s | P1 hook events, P2 transcript growth, P3 process-tree CPU (Windows). `stall_after_s` default 600, overridable (`AW_STALL_AFTER_S`) for demos |
| Hooks install | Installer writing the global harness configs | **Never** written to the global configs. Project-scoped only; `tools/sandbox/` has the wiring: `.claude/settings.local.json` (git-ignored, see setup.md), `.codex/hooks.json` (plus trust: `node codex-aw.js` per run, or global trust that is left to the user), `.agents/hooks.json` |
| Watch surfaces | Tile, list, messages, reply | List, messages and reply screens, notifications, five complication data sources. No Tile |

## Layout

```
apps/android/     Gradle project: :cloud (shared client), :wear (app, complications, notifications), :face (WFF F3b), :phone (session screen)
services/relay/   Node relay, hook shim, adapters, simulator, database rules and emulator config
tools/            push-smoke.js; sandbox/ with project-scoped hooks for all three harnesses
docs/, design/    specs, decisions, mockups, diagrams
```

## Emulators

| Role | AVD | Serial | Image |
|---|---|---|---|
| Phone | `aw-phone` | `emulator-5554` | `system-images;android-35;google_apis;x86_64` |
| Watch | `aw-watch` | `emulator-5556` | `system-images;android-36;android-wear-signed;x86_64` (Wear OS 6.0, large round) |

Always pass `-s <serial>` to adb when more than one device is connected.
