# Architecture

This describes what the code does today. The design specs ([technical-spec.md](technical-spec.md), [visual-spec.md](visual-spec.md)) go deeper and also describe parts that are not built; [DECISIONS.md](DECISIONS.md) overrides them where they disagree, and [PROTOTYPE.md](PROTOTYPE.md) lists where the build deliberately differs from the specs.

## Components

| Component | Where | Job |
|---|---|---|
| Hook shim | `services/relay/hook.js` | Run by each harness hook. Reads the hook JSON from stdin, posts it to the relay on `127.0.0.1` with the bearer token and its own PID, prints the relay's answer. Relay down or slow: prints `{}` and exits 0 |
| Relay | `services/relay/relay.js` | Node 20+, no dependencies. Normalises hook payloads, runs the session state machine and stall rule, samples process trees, writes the snapshot and per-session detail to the database, sends pushes, handles inbox commands, holds permission hooks for an answer, runs headless resumes |
| Harness adapters | `services/relay/adapters/` | Codex and Antigravity: payload to normalised events, hold answer to hook output, resume command. Claude is handled inline in `relay.js` |
| Process helper | `services/relay/lib/procs.ps1`, `procs.js` | One persistent PowerShell process (Toolhelp32 and process times) that answers process-tree snapshots for PID attribution and CPU sampling. Windows only |
| Push transport | `services/relay/lib/transport.js`, `transport-fcm.js` | Turns snapshot changes into FCM HTTP v1 data messages, signs its own OAuth token from the service-account key |
| Database | Firebase Realtime Database (or its local emulator) | Snapshot, detail, heartbeat, device tokens, reply inbox and results, all under `aw/<secret>/` |
| Watch app | `apps/android/wear` (`dev.agentwatch`) | Receives FCM itself, stores the snapshot, feeds five complication data sources, posts notifications with reply actions, session list and messages screens, verify-pull worker |
| Watch face | `apps/android/face` (`dev.agentwatch.face`) | Watch Face Format v4, resources only. Draws time, date, heart rate, battery, and the agent rows, summary and ring from the watch app's complications |
| Phone app | `apps/android/phone` (`dev.agentwatch`) | Session screen for `agentwatch://s/<id>`: recent messages and reply actions. Registers an FCM token only to refresh that screen |
| Shared Android client | `apps/android/cloud` | Database REST client, push message model, FCM token registration, Firebase config read from `google-services.json` |

## Data flow

1. A harness fires a hook. The shim posts the payload to `POST /v1/hook/<harness>`.
2. The relay maps it to a normalised event (prompt, tool start/end, ask, turn end, error, session end), updates the session and records a progress signal.
3. If anything a device would draw changed, the relay writes `snapshot` (and `detail/<id>` for message changes) and hands the snapshot to the push transport.
4. The transport sends an `alert` push for each session that entered an alert state, or a coalesced `state` push for other visible changes.
5. The watch applies the snapshot, refreshes its complications (the face redraws) and posts or updates a notification for alerts.
6. A reply from the watch or phone is a `PUT inbox/<reply_id>`. The relay receives it on its inbox stream, routes it (answer a held hook, resume the session, queue it, or a control operation), writes `results/<reply_id>` and deletes the inbox entry.
7. The device that sent the reply polls `results/` while its reply screen is open.

The PC only opens outbound connections: HTTPS to the database (writes plus one streaming read on `inbox`), HTTPS to FCM and Google OAuth.

## Database paths

All under `aw/<secret>/`. The rules (`services/relay/database.rules.json`) deny everything else, and `aw` itself is not readable, so the secret cannot be listed.

| Path | Written by | Read by | Content |
|---|---|---|---|
| `snapshot` | relay, on every device-visible change | watch, phone | `{ rev, sent_at, presence, notifier, sessions: { <id>: compact session } }`. `notifier` is `"watch"`: the watch posts the notifications |
| `alive_at` | relay, every 5 minutes and at start | devices (verify pull) | Server timestamp; `0` after a clean relay stop |
| `devices/<name>` | each app, when its token or database changes | relay | `{ kind: "watch" \| "phone", fcm_token, updated_at }`. Tokens that FCM reports as unregistered are deleted |
| `detail/<session-id>` | relay | watch messages screen, phone session screen | `cwd`, `last_message`, full `ask`, `last_error`, last 20 messages `{ role, text, at }` (text up to 500 characters) |
| `inbox/<reply-id>` | devices | relay (stream), deleted after handling | Reply or control command |
| `results/<reply-id>` | relay, pruned after 1 hour | devices | `{ status: delivered \| queued \| failed \| expired, via: native \| resume \| none, error }` |

The compact session carries id, harness, state, timestamps (`state_since`, `last_event_at`, `last_progress_at`), title, label (project folder name, up to 12 characters), the open `ask` (kind, text, options), `reply_caps`, `open_url` and flags (`bg`, `long`, `blind`). The data contract is [technical-spec.md section 4](technical-spec.md#4-data-model-and-wire-protocol); message history is in section 4.6.

## Push messages

FCM data messages (all values are strings), following technical-spec 4.4:

| `t` | When | Priority | Collapse | TTL |
|---|---|---|---|---|
| `alert` | A session enters `needs_input`, `stalled`, `error` or `done`, or gets a new question while in `needs_input`. Carries `session_id`, `kind`, `title`, `body` and the snapshot | high | none | 1 hour |
| `state` | Any other change a device would draw, coalesced over 3 seconds. Activity timestamps and message text never cause a push | normal | `aw_state` | 10 minutes |
| `pull` | Instead of `state` when the snapshot would not fit the 4 KB payload limit (an `alert` then drops its snapshot instead) | normal | `aw_state` | 10 minutes |

There is no alert burst on relay start: the first snapshot after a start only sets the baseline. Every high-priority message produces a visible notification, which keeps FCM from deprioritising the app. Not built: `result` pushes and a push on relay shutdown.

## States and stall detection

Six states, in urgency order everywhere: `needs_input` > `stalled` > `error` > `done` > `working` > `idle` (decision D1). On the watch they read NEEDS YOU, SILENT, ERROR, DONE, WORKING and IDLE.

| From | Trigger | To |
|---|---|---|
| new / `idle` / `done` | prompt submitted, or first tool or model event | `working` |
| `working` | permission request, question or elicitation | `needs_input` |
| `working` (Antigravity) | a command tool with no progress for 45 s | `needs_input` ("may need you") |
| `needs_input` | answered, denied, or the next tool or model event | `working` |
| `working` | no progress signal for `stall_after_s` (default 600 s), unless snoozed or `never_stall` | `stalled` |
| `stalled` | any progress signal | `working` |
| active | harness process gone for 30 s without a normal end | `error` (`process_exited`) |
| active | turn ended normally | `done` |
| any | failure event (Claude `StopFailure`, failed Codex model request) | `error` |
| `done` / `error` | acknowledged, or 30 minutes passed | `idle` |
| `idle` | session ended, or idle for 12 hours | removed |

**Long tasks (decision D15).** Tasks routinely run for an hour or more, so duration alone never means `stalled`. A session stalls only when none of these progress signals arrived within the window:

| Signal | Source |
|---|---|
| P1 | Any hook event for the session, including subagent events and the Codex and Antigravity per-model-call hooks |
| P2 | The session's transcript file grew or changed (checked every 5 s) |
| P3 | The tool's process tree (all descendants of the harness process, excluding the harness itself) used at least 0.5 CPU-seconds in the last 60 s, sampled every 15 s during tool and subagent phases |

The harness process is found by walking up the parent chain from the shim's PID to `claude.exe`, `codex.exe` or `agy.exe`. If that fails the session is `blind` and only P1 and P2 apply. The spec's further signals (I/O counters, process churn, loopback peers such as the Gradle daemon, watched paths) are not built. Per-session overrides: snooze, `never_stall` and `stall_after_s` via `control` commands or `PATCH /v1/sessions/<id>` on the relay. A session working for more than 2 hours gets an informational `long` flag, never an alert.

Depth: [technical-spec.md section 3](technical-spec.md#3-stall-detection-redesigned-for-d15).

## Reply ladder

The spec defines four tiers: R1 native (a hook decision), R2 hook hold (keep a `Stop` hook open and turn the reply into a continuation), R3 headless resume, R4 open on phone. The session's `reply_caps` lists only the actions that can work right now, and the watch offers only those.

What is built:

| Reply | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Approve / deny | R1: held `PermissionRequest` hook returns `allow` or `deny` | R1: held `PermissionRequest` hook returns `allow` or `deny` | R1: held `PreToolUse` for `run_command` returns `auto_approve` or `deny` |
| Pick an option | R1: `AskUserQuestion` answer via `updatedInput.answers` (not yet checked against real Claude) | not available | not available |
| Text after the session's process ended | R3: `claude -p --resume <id> "<text>"` | R3: `codex exec resume -m <model> -- <id> <text>` | R3: `agy --conversation <id> --model <model> -p <text>` |
| Text while the process still runs | queued, delivered by R3 once the process exits, expires after 10 minutes | same | same |
| Open on phone | R4: phone app session screen `agentwatch://s/<id>` | same | same |

A hold lasts up to `AW_HOLD_S` (120 s). If no answer arrives the hook returns `{}` and the harness continues with its own dialog or policy. Holds happen whenever the relay thinks you are away, and without presence detection that is always, until a `control` command with `op: "away", value: false` arrives. R2 (Stop-hook hold), Claude Channels and vendor deep links are not built.

On the watch, replies come from notification actions (Approve, Deny, Reply with voice or keyboard through the system input picker, Snooze 30 min for stalled sessions) and from the messages screen (Deny / phone / Approve bar, option buttons, voice and keyboard). Option answers given by voice are matched to the option labels on the watch before sending.

Depth: [technical-spec.md section 2.3](technical-spec.md#23-reply-delivery-ladder) and [section 4.5](technical-spec.md#45-commands-device--relay-via-inbox).

## Battery strategy

The watch receives FCM directly (spike K12, "watch-direct"); the phone is not a gateway. The aim is no network activity on the watch unless something changed or you are looking at it.

- **No socket between pushes.** Pushes carry the snapshot, so a state change costs one FCM wake and no extra request.
- **Pull on open, stream while visible.** A screen of the watch app pulls once when it resumes and keeps a database stream only while it is visible and interactive; ambient or paused closes it.
- **Verify pull instead of a heartbeat push.** A one-shot WorkManager job runs 15 minutes after the last contact (30 minutes when every session is idle) and reads `alive_at` and the snapshot. A stale heartbeat means NO LINK (relay), a failed request means NO LINK (network). Any push or pull reschedules it, so an active relay costs no extra wakeups. The face also has a timeline expiry, so it shows NO LINK even if the worker cannot run.
- **Complication updates on visible change only.** Alert transitions refresh immediately; other changes go through a token bucket (burst 6, refill 1 per 5 minutes). Ages count up on the watch without updates.
- **Measured so far:** on the Wear OS emulator, radio-active time over 8 minutes went from 56% with the old always-on stream to 0% in push mode. Battery drain on a real watch is not measured.

The old always-on stream still exists in debug builds as a fallback for emulators without push (see [setup.md](setup.md#local-emulator-mode)).

Depth: [technical-spec.md sections 1.3, 5.5 and 5.8](technical-spec.md#13-link-health-and-no-link-d10).

## Security model

Single user by design (brief requirement 6). The database path secret is the only protection for the cloud data, and anyone with it can read session text and approve held tool calls. The relay listens on `127.0.0.1` only and requires a bearer token. The service-account key on the PC can send pushes and access the whole database; keep it outside the repository. Session titles, messages and questions pass through Google (decision D19).
