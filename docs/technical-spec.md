# Agent Watch — Technical Spec

Status: revision 3, 2026-12-18. Source of requirements: `docs/BRIEF.md`. `docs/DECISIONS.md` overrides this file where they disagree. Revision 2 applied D14 (transport) and D15 (long tasks) and aligned with D1–D10. Revision 3 adds the message history (section 4.6, spike K15, Q16–Q18) and aligns section 5 with D20–D23.
State names (`working`, `needs_input`, `done`, `stalled`, `error`, `idle`) and harness ids (`codex`, `claude`, `antigravity`) are used exactly as defined in the brief.

Every harness integration below was researched from current vendor docs (accessed 2026-12-18), not inherited from any earlier project.

Evidence markers: **[V]** = stated in a cited doc; **[U]** = unverified / inferred, needs the named spike before it is relied on. Sources are listed in section 11 as `[S#]`.

Naming: decisions made in this spec are `T1…T10` (section 0). `D1…D15` always means `DECISIONS.md`.

---

## 0. Summary of this spec's decisions

| # | Decision | One-line reason |
|---|---|---|
| T1 | One **relay** process on the Windows dev PC, started at user logon; it listens on `127.0.0.1` only and makes **outbound connections only** | All three harnesses run there; D14 forbids an always-on VPN and inbound reachability |
| T2 | **Primary transport: Firebase.** FCM data messages push state and alerts to the devices; a Realtime Database (RTDB) path holds the session snapshot, the relay heartbeat and the reply queue | FCM is the only path that wakes a dozing Android device without the app holding a socket [S23]; RTDB gives snapshot + reply queue over plain HTTPS with a streaming listener for the relay [S27] |
| T3 | **Fallback transport: custom ntfy client** (ntfy.sh topics, relay publishes and subscribes outbound) behind the same relay `Transport` interface | No Google project needed; but a custom Android client must hold a socket or lean on the ntfy app, and it cannot serve the watch directly |
| T4 | All three harnesses emit events through their **native lifecycle hooks** (HTTP hook for Claude, `curl` command hooks for Codex and Antigravity) | All three ship hooks with near-identical shapes [S1][S5][S8]; no wrappers, no protocol proxying |
| T5 | Replies use a 4-tier ladder: native structured path → **hook-hold** → headless resume → open-on-phone | No harness offers one clean "send text to an idle interactive session" API |
| T6 | `stalled` means **no progress signal of any kind** for N minutes (default 10). Signals include process-tree CPU and I/O of the tool's child processes, so silence or duration alone never stalls a session (D15) | Hour-long builds and runs are routine |
| T7 | Watch face is a **WFF v4** resource-only package; live data comes from **our own complication data sources** in a separate Wear app | WFF is mandatory for all watch faces since Jan 2026 [S11]; WFF cannot run code |
| T8 | Complications are **push-updated on state transitions only**; elapsed time uses time-dependent text; NO LINK is decided by a verifying pull, not by silence | Fits the "≤ 1 `requestUpdate()` per 5 min on average" guidance [S13]; D10 |
| T9 | Device path, v1: FCM → **phone app** → notification (bridged) + Wear Data Layer → watch. Spike K12 tests FCM **direct to the wear app**; if it passes, the phone app shrinks to the open-on-phone target | Phone FCM is well-trodden; watch-direct FCM is docs-recommended [S16] but its latency on a Pixel Watch 3 is unmeasured |
| T10 | Security ceiling: one shared secret (a long random RTDB path segment / topic name, plus the localhost bearer token). No pairing, signing, Firebase Auth, or encryption layers | Brief requirement 6 |

---

## 1. Topology

```text
 Windows 11 dev PC                         Google cloud (Spark, free)        Android phone              Pixel Watch 3
┌───────────────────────────────────┐   ┌──────────────────────────┐   ┌────────────────────┐   ┌──────────────────────┐
│ claude ─ http hooks ───────────┐  │   │ RTDB  /aw/<SECRET>/      │   │ phone app          │   │ wear app             │
│ codex  ─ command hooks (curl) ─┼► │   │   snapshot               │   │ - FCM receiver     │   │ - complication srcs  │
│ agy    ─ command hooks (curl) ─┘  │   │   alive_at               │   │ - notifications    │   │ - Tile, reply UI     │
│        relay  127.0.0.1:8765      │──►│   devices/  inbox/       │◄──│ - HTTPS to RTDB    │◄─►│ - Data Layer listener│
│ - session store, liveness sampler │◄──│   results/               │   │ - Data Layer bridge│ DL│ (K12: own FCM + HTTPS│
│ - reply router, local dashboard   │SSE│                          │   │ - session screen   │   │  to RTDB, no phone)  │
│ - Transport: firebase | ntfy      │──►│ FCM ─────────────────────┼──►│                    │   │ face package (WFF)   │
└───────────────────────────────────┘   └──────────────────────────┘   └────────────────────┘   └──────────────────────┘
        all arrows from the PC are outbound HTTPS
```

### 1.1 Decisions

1. **Relay location: the dev PC**, in the interactive user session (needed for presence, section 2.4, and process sampling, section 3). Hooks post to `http://127.0.0.1:8765`. Nothing listens on any other interface.
2. **Outbound only (D14).** The relay opens exactly these connections: HTTPS to FCM (`fcm.googleapis.com`) to send [S25], HTTPS to RTDB to write, and one long-lived HTTPS streaming read on the RTDB `inbox` path to receive replies [S27]. No VPN, no port forward, no inbound firewall rule.
3. **Push: FCM data messages** to every device token registered under `devices/`.
   - `priority: high` only for messages that produce a user-visible alert (→ `needs_input`, `stalled`, `error`, `done`). FCM delivers high priority immediately and can wake a sleeping device [S23] **[V]**. High-priority messages that do not lead to a visible notification get deprioritized over a 7-day window [S23] **[V]**, which is why only alerts use it.
   - `priority: normal`, `collapse_key: aw_state` for all other visible changes. Normal priority is immediate when the device is awake and may wait in Doze [S23] **[V]**.
   - Per-device limits are far above need: 240 messages/min and 5,000/hour per Android device; collapsible messages burst 20, refill 1 per 3 min [S24] **[V]**. Expected volume is 150–400 messages/day.
   - The compact snapshot rides inside the data payload (target ≤ 3 KB). The 4 KB data limit is **[U]** (not on the pages fetched); if a snapshot is larger the message carries only `rev` and the device pulls.
4. **Cloud store: Realtime Database, not Firestore.**

   | Criterion | RTDB | Firestore |
   |---|---|---|
   | Free (Spark) limits | 1 GB stored, 10 GB/month download, 100 simultaneous connections [S26] **[V]** | 1 GiB stored, 50K reads / 20K writes / 20K deletes per day [S26] **[V]** |
   | Our traffic | ≈ 600 small writes/day, ≈ 10 MB/month download, 1 connection | ≈ 600 writes + a few hundred reads/day |
   | Device access | Plain HTTPS `GET`/`PUT` on `…/path.json` [S27] **[V]**, no SDK needed on phone or watch | REST is verbose; listeners need the SDK |
   | Relay receive | REST streaming (Server-Sent Events: `put`, `patch`, `keep-alive`) [S27] **[V]** or Admin SDK listener | SDK listener only |
   | Verdict | **Chosen**: one JSON tree, byte-metered, trivially within limits | Would also fit; no advantage here |

   Cloud Functions are not available on Spark [S26] **[V]** and are not used; nothing in the cloud runs our code.
5. **Replies: devices write, relay listens.** A device `PUT`s the reply command to `inbox/<reply_id>`. The relay's streaming read delivers it within about a second; the relay acts, writes `results/<reply_id>`, deletes the inbox entry, and pushes the result by FCM. Listener, not poll: a poll would add latency or constant traffic, and the stream is a single outbound connection. On stream drop the relay reconnects with backoff and re-reads `inbox` in full, so nothing is lost.
6. **Access control (T10).** RTDB rules deny everything except under one long random child: `{"rules":{"aw":{"$secret":{".read":true,".write":true}}}}`. The secret path is the shared bearer token; it cannot be listed because `/aw` itself is unreadable (**[U]** standard rules behaviour, confirm in the rules simulator). The relay authenticates with a service-account key through the Admin SDK [S25] **[V]**.
7. **Who receives pushes (T9).**
   - **v1 baseline:** phone app's `FirebaseMessagingService` receives; it posts the notification (bridged to the watch) and writes the Data Layer item. No service runs between pushes.
   - **K12 variant:** the wear app registers its own FCM token and receives directly; it updates complications, posts watch-local notifications, and `PUT`s replies itself over the watch's network (Bluetooth proxy, Wi-Fi or LTE [S16]). Google's Wear docs recommend FCM for watches and say it works well with Doze [S16] **[V]**; actual latency in ambient and over the Bluetooth proxy is **[U]**.
   - The relay does not care: it pushes to every registered token; devices drop anything with `rev` ≤ what they hold. The snapshot's `notifier` field (`phone` | `watch`) says which device posts notifications, so there are never two.
8. **Fallback transport: ntfy (T3).** Same relay interface, selected in `relay.toml`.

   | Aspect | Design | Evidence |
   |---|---|---|
   | Server | ntfy.sh public server; topics `aw-<secret>-down` and `aw-<secret>-up`. Self-hosting would need a host reachable from the phone, i.e. a VPS or the VPN that D14 rules out | — |
   | Relay → device | Relay `POST`s snapshot/alert JSON to the `down` topic | [S17] **[V]** |
   | Device receive, option A | The stock ntfy app subscribes; our phone app receives `io.heckel.ntfy.MESSAGE_RECEIVED` broadcasts. On ntfy.sh the Play build uses Firebase, and without "instant delivery" messages may lag by minutes or hours; instant delivery is a foreground service with a permanent notification | [S29] **[V]**; whether a manifest receiver in our app gets the broadcast on current Android is **[U]** |
   | Device receive, option B | Our phone app holds `wss://ntfy.sh/<topic>/ws` or the JSON stream in its own foreground service | [S28] **[V]**; Doze reliability **[U]** |
   | Catch-up | `GET …/json?poll=1&since=latest` returns the latest cached message; server cache defaults to 12 h | [S28][S17] **[V]** |
   | Device → relay | Device `POST`s the reply to the `up` topic; relay holds an outbound JSON stream on it | [S28] **[V]** |
   | Limits on ntfy.sh | Per-visitor request bucket of 60 with slow refill; daily message cap exists but the number was not confirmed | [S32] **[U]** |
   | Watch-direct | Not possible: no ntfy client for Wear OS was found, and a socket-holding service on the watch is ruled out | **[U]** |

9. **Local dashboard.** The relay still serves `http://127.0.0.1:8765/` for use at the desk (state, thresholds, liveness debug). It is not reachable from the phone and is no longer an open-on-phone target (section 6).

### 1.2 Why Firebase is primary and ntfy the fallback

| Criterion | Firebase (FCM + RTDB) | Custom ntfy client |
|---|---|---|
| Wakes a dozing phone with no service of ours | Yes, high priority [S23] | Only via the ntfy app's own FCM path on ntfy.sh, or a foreground service [S29] |
| Always-on socket on the phone | None | Required for timely delivery (ours or the ntfy app's) |
| Can serve the watch directly | Yes, if K12 passes [S16] | No |
| Structured state + reply queue | RTDB | Topics only; "latest message" as snapshot |
| Relay side | Outbound HTTPS + one stream | Outbound HTTPS + one stream |
| Setup cost | Firebase project, `google-services.json`, service-account key on the PC (≈ 20 min, once) | Pick two topic names |
| Data exposure | Session titles, last message, ask text pass through Google | Same content passes through ntfy.sh and is cached 12 h [S17] |
| Free-tier fit | Far inside limits [S24][S26] | Probably fine; limits unconfirmed [S32] |

The always-on phone WebSocket and Tailscale from revision 1 are gone (D12/D13 superseded by D14).

### 1.3 Link health and NO LINK (D10)

A device cannot tell "nothing happened" from "the link is broken" by silence, and normal-priority pushes can be late in Doze [S23]. So NO LINK is decided by a pull, never by a timer alone.

| Piece | Rule |
|---|---|
| Relay heartbeat | Relay writes `alive_at` (server timestamp) to RTDB every 5 min, always, including when every session is `idle` (D10). On clean shutdown it writes `alive_at: 0` and sends one normal-priority push |
| Contact | Any FCM message received or any successful pull sets `last_contact = now` on the device |
| Verify pull | Scheduled for `last_contact + 15 min` (30 min while all sessions are `idle`). It does `GET alive_at` and `GET snapshot/rev` (two tiny requests) |
| Result: pull OK, `alive_at` younger than 12 min | Link OK; apply snapshot if `rev` is newer; reschedule |
| Result: pull OK, `alive_at` older than 12 min or 0 | **NO LINK (relay)**: PC asleep, relay stopped or PC offline. Sessions stay listed, greyed |
| Result: pull fails | **NO LINK (device)**: no network on the phone/watch |
| Watch face without code | Each complication timeline entry is valid until `synced_at + 25 min` (40 min all-idle); the default entry after that renders NO LINK. The verify pull normally rewrites `synced_at` first, so the face only flips when the pull really could not confirm the link |
| Worst-case detection | Relay death is shown within ≈ 27 min (15 min to the pull + 12 min heartbeat age); tunable down at the cost of more pulls |

---

## 2. Per-harness adapters

### 2.1 What each harness offers (researched)

| Fact | `claude` | `codex` | `antigravity` |
|---|---|---|---|
| Hook system | Yes, ~35 events; handler types `command`, `http`, `mcp_tool`, `prompt`, `agent` [S1] **[V]** | Yes; events `SessionStart, SubagentStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, PreModelRequest, PostModelRequest, PreCompact, PostCompact, SubagentStop, Stop, Interrupt, SessionEnd`; handlers `command`, `mcp_tool` [S5] **[V]** | Yes; events `SessionStart, PreToolUse, PostToolUse, PreInvocation, PostInvocation, Stop`; handler `command` only [S8] **[V]** |
| Hook config location | `~/.claude/settings.json` (user scope) [S1] | `%USERPROFILE%\.codex\hooks.json` or `[hooks]` in `config.toml` [S5] **[V]** | `~/.gemini/config/hooks.json` (global) or `.agents/hooks.json` [S8] **[V]** |
| Applies to desktop app | Hooks run in terminal, IDE extensions, Desktop app [S1] **[V]** | CLI documented; Codex desktop app not checked **[U]** | CLI, Antigravity App and IDE [S8] **[V]** |
| Session id in payload | `session_id`, `transcript_path`, `cwd` [S1] **[V]** | `session_id`, `transcript_path`, `cwd`, `model`, `turn_id` [S5] **[V]** | `conversationId`, `transcriptPath`, `cwd`, `workspacePaths` [S8] **[V]** |
| Turn finished | `Stop` (has `last_assistant_message`, `background_tasks`) [S1] **[V]** | `Stop` (has `last_assistant_message`) [S5] **[V]** | `Stop` (has `terminationReason`, `fullyIdle`, `error`) [S8] **[V]** |
| Needs approval | `PermissionRequest` (tool name + input) [S1] **[V]** | `PermissionRequest` ("when Codex is about to ask for approval") [S5] **[V]** | **No dedicated event**; approval is expressed only through `PreToolUse` decisions [S8] **[V]** |
| Needs an answer | `PreToolUse`/`PermissionRequest` on `AskUserQuestion`, `ExitPlanMode`; `Elicitation`; `Notification` types `idle_prompt`, `agent_needs_input` [S1] **[V]** | No dedicated question hook found **[U]** | None found **[U]** |
| Failure | `StopFailure` with `error` (`rate_limit`, `server_error`, …) [S1] **[V]** | `PostModelRequest.status = failed` + `error` [S5] **[V]** | `Stop.error`, `PostToolUse.error` [S8] **[V]** |
| Hook can decide an approval | Yes: `hookSpecificOutput.decision.behavior = allow|deny` [S1] **[V]** | Yes: same shape; `updatedInput` rejected [S5] **[V]** | `PreToolUse.decision` = `allow|auto_approve|deny|ask|force_ask|…` but fires for every tool call, not only gated ones [S8] **[V]** |
| Hook can continue after stop | `Stop` → `decision:"block"` + `reason`; capped at 8 consecutive continuations [S1] **[V]** | `Stop` → `decision:"block"` + `reason`, "reason becomes a new continuation prompt" [S5] **[V]** | `Stop` → `decision:"continue"` + `reason` (injected as system message) [S8] **[V]** |
| Hook default timeout | 600 s (`command`, `http`); per-hook `timeout` [S1] **[V]** | 600 s; `SessionEnd`/`Interrupt` 1 s [S5] **[V]** | 30 s; per-hook `timeout` [S8] **[V]**, upper bound **[U]** |
| Legacy notifier | — | `notify` program, called with one JSON argument; "currently only `agent-turn-complete`"; payload has `thread-id`, `turn-id`, `cwd`, `input-messages`, `last-assistant-message` [S33] **[V]**; superseded here by hooks, kept as a message-capture backup (section 4.6) | `notifications` setting (default false) [S9] **[U]** |
| Push text into a running interactive session | **Channels** (research preview): MCP server emits `notifications/claude/channel`; needs `--channels`/`--dangerously-load-development-channels`, interactive CLI only, ignored in `-p`/Agent SDK [S3][S4] **[V]** | `turn/start` / `turn/steer` on an App Server the TUI is attached to; WebSocket transport is "experimental and unsupported"; multi-client behaviour not documented [S7] **[U]** | Not documented [S9] **[U]** |
| Headless resume | `claude -p "<text>" --resume <session_id>` [S2] **[V]** | `codex exec resume <SESSION_ID> "<text>"` [S6b] **[V]** | `agy -p "<text>" --conversation <id>` [S9] **[V]** |
| Vendor remote UI | Remote Control → `claude.ai/code` + Claude mobile app; forwards permission prompts and `AskUserQuestion`; own push notifications [S2b] **[V]** | ChatGPT mobile app drives the Codex **desktop app**; Windows support reported May 2026 [S6c]; CLI coverage **[U]** | Remote Control → `antigravity.google.com`, per-conversation link, approvals and questions answerable remotely, PWA notifications [S10] **[V]** |

### 2.2 Event emission (how each harness feeds the relay)

Common rule: every hook posts the **raw harness payload** to `POST /v1/hook/{harness}` on localhost; the relay normalises it (section 4.2). Adapters contain no logic. Non-hold events use a 2 s timeout so a dead relay never blocks an agent (for Claude, a failed HTTP hook is a non-blocking error [S1] **[V]**).

| Harness | Mechanism | Events subscribed |
|---|---|---|
| `claude` | `type: "http"` hooks in `~/.claude/settings.json`, header `Authorization: Bearer $AW_TOKEN` via `allowedEnvVars` [S1] | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `PermissionDenied`, `Notification`, `SubagentStart`, `SubagentStop`, `Elicitation`, `Stop`, `StopFailure`, `Interrupt`, `SessionEnd` |
| `codex` | `type: "command"` hooks in `%USERPROFILE%\.codex\hooks.json`: `curl.exe -s -m <t> -H "Authorization: Bearer %AW_TOKEN%" -H "Content-Type: application/json" --data-binary @- http://127.0.0.1:8765/v1/hook/codex` | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PermissionRequest`, `PreModelRequest`, `PostModelRequest`, `SubagentStart`, `SubagentStop`, `Stop`, `Interrupt`, `SessionEnd` |
| `antigravity` | `type: "command"` hooks in `~/.gemini/config/hooks.json`, same `curl.exe` line (runs under `cmd.exe` on Windows [S8]) | `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, `Stop` |

Notes:
- Claude example (shape only):
  ```json
  { "hooks": { "Stop": [ { "hooks": [ {
      "type": "http", "url": "http://127.0.0.1:8765/v1/hook/claude", "timeout": 1800,
      "headers": { "Authorization": "Bearer $AW_TOKEN", "X-AW-Bridge": "$CLAUDE_CODE_BRIDGE_SESSION_ID" },
      "allowedEnvVars": ["AW_TOKEN", "CLAUDE_CODE_BRIDGE_SESSION_ID"] } ] } ] } }
  ```
  `CLAUDE_CODE_BRIDGE_SESSION_ID` is set while Remote Control is connected [S1] **[V]**; whether it interpolates in HTTP-hook headers and equals the `claude.ai/code/<id>` URL id is **[U]** (spike K8).
- Every hook call also tells the relay **which process is the harness**: the relay looks up the owning PID of the incoming localhost connection and walks up the parent chain (section 3.2). No harness passes a PID in its payload.
- Codex requires a one-time trust review of new or changed hooks (`/hooks`); changed hooks are skipped until re-trusted [S5] **[V]**. The install script must tell the human to do this.
- Antigravity user-level hook failures are logged and ignored [S8] **[V]**, so a dead relay cannot block `agy`.
- Claude `Notification(permission_prompt)` is delayed and presence-dependent in terminals and fires ~6 s late in the Desktop app [S1] **[V]**, so `PermissionRequest` is the primary `needs_input` signal and `Notification` is only a backup.
- Claude cloud sessions do not read local `~/.claude/settings.json` [S1] **[V]**: they are out of scope (section 9).

### 2.3 Reply delivery ladder

A reply is tried on the first tier that is available for that session at that moment. The session object advertises what is currently possible in `reply_caps` so the watch only offers actions that can work.

| Tier | Name | What it is | Works when |
|---|---|---|---|
| R1 | `native` | Harness-specific structured path: hook decision for approvals/questions; Claude Channel for free text | See per-harness table |
| R2 | `hook_hold` | The relay keeps a `Stop` or `PermissionRequest` hook response open while the human is **away**; the reply becomes the hook's output | Hook is currently held (section 2.4) |
| R3 | `resume` | Relay runs the harness's headless resume command with the reply as the prompt | Session's interactive process has **exited** (`SessionEnd` seen or harness PID gone). Never used while a TUI still has the session open: the two would diverge |
| R4 | `open_on_phone` | No injection; hand the human to the vendor remote UI or the phone app's session screen | Always |

Per harness:

| Reply kind | `claude` | `codex` | `antigravity` |
|---|---|---|---|
| Approve / deny a tool call | R1: `PermissionRequest` hook returns `decision.behavior` [S1]. Also R1 via Channel permission relay (`notifications/claude/channel/permission`, runs in parallel with the local dialog, first answer wins) [S4] | R1: `PermissionRequest` hook returns `decision.behavior` [S5] | R4 only (no approval event) |
| Answer a multiple-choice question | R1: `PermissionRequest`/`PreToolUse` on `AskUserQuestion` returns `allow` + `updatedInput.answers` [S1] | R4 (no question hook found) **[U]** | R4 |
| Free text after the turn ended (`done`) | R1: Channel message, if the session was launched with the channel [S3][S4]; else R2: `Stop` hold → `decision:"block"`, `reason:<text>` | R2: `Stop` hold → `decision:"block"`, `reason:<text>` (becomes the continuation prompt [S5]) | R2: `Stop` hold → `decision:"continue"`, `reason:<text>` (arrives as a system message [S8]) |
| Free text mid-turn (`working`) | R1: Channel message (queued to next turn [S4]) | Not supported in v1 (see spike K6) | Not supported |
| Free text after process exit | R3: `claude -p --resume` [S2] | R3: `codex exec resume` [S6b] | R3: `agy -p --conversation` [S9] |

Honest limits:
- **Claude Channels** are a research preview; a custom channel needs `--dangerously-load-development-channels server:agentwatch`, which shows a confirmation dialog at every launch and is not offered by `claude --help` [S3][S4] **[V]**. Availability inside the Desktop app's Code tab is **[U]** (assume no). Channels are therefore an optional upgrade, not the baseline.
- **Hook-hold replies are not real user turns.** Claude presents `reason` as stop-hook feedback and stops honouring it after 8 consecutive continuations without a tool call [S1] **[V]**; Antigravity injects a system message [S8] **[V]**. The relay prefixes the text with `Message from the user (sent remotely): ` to make intent unambiguous.
- **Whether a held `PermissionRequest` hook delays the local dialog** is **[U]** for both Claude and Codex (spike K2). The design assumes it does, which is why holds only happen when the human is away.
- **Terminal keystroke injection and PTY wrappers** are not used (section 9).

### 2.4 Hook-hold and presence

The relay decides, per incoming `Stop` / `PermissionRequest` hook, whether to answer immediately or hold.

| Item | Rule |
|---|---|
| Presence source | Windows last-input time (`GetLastInputInfo`) and workstation lock state, read by the relay in the user session |
| `away` | No input for `away_after_s` (default 120) or workstation locked, or manual override "Away" sent from the watch/phone as a `control` command through `inbox/` (section 4.5) |
| Hold start | Hook arrives while `away` → response kept open; session gets `reply_caps` += `hook_hold` |
| Hold end | Reply arrives → hook output carries it. Presence returns → all holds released with an empty body (harness proceeds as if no hook decided). `hold_max_s` reached → released empty |
| `hold_max_s` | Claude 1500, Codex 540, Antigravity 25 by default; hook `timeout` is set 60 s above this (Antigravity ceiling **[U]**, spike K5) |
| At-desk behaviour | Hooks return within milliseconds; local UI is never delayed |

```text
on hook(h, ev) where ev in {Stop, PermissionRequest, AskUserQuestion}:
    s = upsert_session(h, ev); apply_state(s, ev); publish(s)
    if not away(): return {}                      # harness shows its normal UI
    wait until first of:
        reply r for s        -> return render_hook_output(h, ev, r)   # tier R1/R2
        presence returns     -> return {}
        hold_max_s elapsed   -> return {}
```

### 2.5 Capability matrix

| Capability | `claude` | `codex` | `antigravity` |
|---|---|---|---|
| notify-finish | **works** — `Stop` hook | **works** — `Stop` hook | **works** — `Stop` hook (`fullyIdle`) |
| notify-needs-input | **works** — `PermissionRequest`, `AskUserQuestion`, `Elicitation`; `Notification` as backup | **partial** — approvals via `PermissionRequest`; free-form questions only surface as a finished turn | **partial** — heuristic only: gated tool started, no result and no child process within `approval_suspect_s` (section 3.5) |
| heartbeat / liveness | **works** — hooks + transcript + process-tree sampling; no per-model-call hook | **works** — hooks incl. `PreModelRequest`/`PostModelRequest` + transcript + process-tree sampling | **works** — hooks incl. `PreInvocation`/`PostInvocation` + transcript + process-tree sampling |
| reply-inject | **partial** — approvals and choices work via hook decision; free text needs hook-hold (away only) or the Channel (preview flag) | **partial** — approvals via hook decision; free text via hook-hold (away only) or `exec resume` after exit | **partial** — free text via `Stop` hold (short window, system message) or `--conversation` after exit; no approvals |
| open-on-phone deep link | **works** when Remote Control is on — `https://claude.ai/code/<id>` [S2b]; else phone app session screen | **partial** — phone app session screen; ChatGPT-mobile link for CLI sessions **[U]** | **works** when Remote Control is on — `https://antigravity.google.com/r/<instance>?p=c%2F<conversationId>` [S10]; else phone app session screen |

---

## 3. Stall detection (redesigned for D15)

### 3.1 Principle

`stalled` = the session is `working` and the relay has seen **no progress signal of any kind** for `stall_after_s` (default **600 s**). Elapsed time in a phase is never a reason. A tool call that has run for three hours with its processes still consuming CPU or doing I/O is `working`.

### 3.2 Finding the processes

| Step | Mechanism | Evidence |
|---|---|---|
| Harness PID | While a hook request is open, the relay reads the owning PID of the client end of that localhost connection (`GetExtendedTcpTable`, owner-PID table) and walks parents (`CreateToolhelp32Snapshot`) until it reaches the harness executable: `claude`/its `node`, `codex`, `agy`. For Claude HTTP hooks the connection comes from the harness itself; for `curl` hooks the chain is `curl → cmd → harness` | API returns owner PID per connection [S31] **[V]**; the walk working for all three harnesses and the Desktop app is **[U]** (spike K13) |
| Tool tree | All descendants of the harness PID, re-enumerated every sample | — |
| Loopback peers | Any local process that holds the other end of a `127.0.0.1`/`::1` TCP connection opened by a process in the tool tree (same TCP table). This pulls in detached workers such as the Gradle daemon, a Bazel server or `adb` server, which are not children of the tool | [S31] **[V]** for the table; usefulness **[U]** (K13) |
| Sampling | Every 15 s, only for sessions in `working`; one process snapshot and one TCP table read per tick shared by all sessions | — |
| If attribution fails | Session is marked `liveness: "blind"`; only signals P1, P2, P7 apply and the blind default is `stall_after_s = 1800` in tool phase | — |

### 3.3 Progress signals

Any one of these sets `last_progress_at = now`.

| # | Signal | Applies in | Threshold (default) | Notes |
|---|---|---|---|---|
| P1 | Any hook event for the session (including events from its subagents) | all phases | — | Codex/Antigravity model hooks mark each model call [S5][S8] |
| P2 | Transcript file grew or its mtime changed (`transcript_path`) | all phases | — | Claude writes it asynchronously [S1] |
| P3 | CPU time consumed by the **tool tree + loopback peers** | tool, subagent | ≥ 0.5 CPU-seconds per 60 s window | The harness process's own CPU is excluded: its TUI spinner burns CPU even when hung |
| P4 | I/O bytes transferred (read + write + other) by the tool tree + loopback peers | tool, subagent | ≥ 16 KB per 60 s window | `GetProcessIoCounters` [S30] **[V]** |
| P5 | A process was created or exited inside the tool tree | tool, subagent | — | Build steps, test workers |
| P6 | Bytes **read** by the harness process itself increased | model | ≥ 1 KB per 60 s window | Proxy for "the API stream is still delivering". Whether socket reads show in the read counter, and whether terminal input pollutes it, is **[U]** (K13) |
| P7 | Watched paths changed: newest mtime under configured globs (per project in `relay.toml`, e.g. `**/build/**`, `*.log`), plus Claude background-task output | all phases | — | Opt-in; bounded scan (depth 4, 2,000 entries) |

Not signals: wall-clock duration, the harness's own CPU, console output of the harness.

### 3.4 Thresholds and overrides

| Setting | Default | Range | Scope |
|---|---|---|---|
| `stall_after_s` | 600 | 60–7200 | global → per-harness → per-project (`cwd` prefix) → per-session (most specific wins) |
| `stall_after_s` when `liveness = blind`, tool phase | 1800 | 300–14400 | same |
| `cpu_floor_s`, `io_floor_bytes` | 0.5, 16384 | — | global, per-project |
| `watch_paths` | none | — | per-project |
| `snooze_until` | — | 15 / 30 / 60 min buttons | per-session |
| `never_stall` | false | — | per-session (for known idle-waiters, e.g. a task that sleeps between polls) |
| `long_run_note_s` | 7200 | — | global; purely informational "running 2 h+" tag on the session, never an alert |

Per-session values are set from the local dashboard or from the phone/watch as a `control` command (section 4.5).

### 3.5 State machine

| From | Trigger | To |
|---|---|---|
| (none) / `idle` / `done` | prompt submitted (or first tool/model event) | `working` |
| `working` | approval or question requested | `needs_input` |
| `working` (`antigravity`, tool phase, tool in `gated_tools`) | no result **and no child process started** within `approval_suspect_s` (default 45) | `needs_input` with `ask.kind = "suspected_approval"` |
| `needs_input` | tool result, permission denied, next tool/model event, new prompt, child process appears | `working` |
| `working` | `now - last_progress_at > stall_after_s`, not snoozed, not `never_stall` | `stalled` |
| `stalled` | **any** progress signal P1–P7 | `working` (or whatever an event implies) |
| `working` / `needs_input` / `stalled` | harness PID no longer exists, no `Stop`/`SessionEnd` seen, 30 s grace | `error` (`process_exited`) |
| `working` / `needs_input` / `stalled` | turn ended normally | `done` |
| any | failure event (Claude `StopFailure`, Codex failed model request that ends the turn, Antigravity `Stop.error`) | `error` |
| `working` / `needs_input` | user interrupt | `idle` |
| `done` / `error` | acknowledged (notification dismissed, reply sent) or `done_ttl_s` (default 1800) elapsed | `idle` |
| any | session end, or `idle` for 12 h | removed |

`needs_input` and `done` never become `stalled`. Claude `Stop` with running `background_tasks` [S1] is `done` with a "bg" flag and is not stall-checked.

### 3.6 Walk-throughs

**A 70-minute Gradle build (tool phase).**
1. `PreToolUse` (P1) → tool phase. The harness spawns `cmd → gradlew → java` (client): P5.
2. The client connects to the Gradle daemon over loopback; the daemon and its Kotlin/worker processes become loopback peers.
3. For 70 minutes the daemon burns CPU compiling, dexing, running R8 and tests, and reads/writes the build directory: P3 and P4 fire on almost every 60 s window. Worker processes come and go: P5.
4. No hook fires and the transcript does not change during those 70 minutes. `last_progress_at` still advances each minute, so the session stays `working`. After 2 h it would gain the informational "2 h+" tag, nothing more.
5. If the build genuinely hangs (waiting on a lock, a dead network fetch, a test deadlocked with idle threads): CPU and I/O fall below the floors, no processes change, and 10 minutes later the session becomes `stalled`. When the build moves again, P3/P4 clear it back to `working`.

**A 1-hour model-driven run with no long tool call.** In practice this is a chain of model calls, tool calls and subagents. Each tool call and subagent event is P1 (all harnesses); each model call is bracketed by P1 on Codex and Antigravity; each completed assistant message or tool result is a transcript write, P2. A single silent model request (long thinking) is covered by the 10-minute window and, where it works, by P6. The session stays `working` for the hour because signals keep arriving, not because of any allowance for duration. If the API connection hangs, nothing arrives and it is `stalled` after 10 minutes.

**A subagent fan-out.** Child-agent hooks count for the parent (Claude `agent_id` [S1], Antigravity `rootConversationId` [S8]); their tool processes are in the same tree.

### 3.7 Known blind spots and false-positive handling

| Case | Behaviour | Mitigation |
|---|---|---|
| Tool legitimately idle-waits (sleep between polls, waiting for a remote CI job) | Would stall after 10 min | Polls usually produce CPU/I-O blips or output; otherwise `never_stall` / higher `stall_after_s` / snooze for that session |
| Busy-loop hang (CPU spinning, no real progress) | Stays `working` | Accepted false negative; the "2 h+" tag is the only hint |
| Work runs inside WSL or a container | Linux processes are not in the Windows tree; only `wsl.exe`/VM host activity is visible **[U]** | `watch_paths` on the output directory; treat `wsl.exe` in the tree as "blind" for CPU and rely on I/O through it (K13) |
| Remote work (ssh, cloud build) with a quiet local client | Local client shows little I/O | `watch_paths` or per-session threshold |
| PC asleep / relay restarted | No samples | On resume/start, `last_progress_at` is reset to now for every `working` session; stall needs a full window after that |
| Agent process killed | `error` (`process_exited`) after 30 s instead of waiting for a stall | — |
| Stall flapping | `stalled → working → stalled` within 10 min does not re-notify | — |
| Antigravity suspected approval was a slow command | A child process or `PostToolUse` clears it; the alert text says "may be waiting for approval" | — |

Stall notification: one alert on the transition, repeated once after a further `2 × stall_after_s`, then silent. The face keeps showing it until cleared, with the age since `last_progress_at` (D9).

---

## 4. Data model and wire protocol

### 4.1 Session object

```json
{
  "id": "claude:0b9f6c1e",
  "harness": "claude",
  "native_id": "0b9f6c1e-…",
  "title": "agent-watch · write the relay skeleton",
  "cwd": "C:\\work\\agent-watch",
  "state": "needs_input",
  "state_since": "2026-12-18T14:02:11Z",
  "last_event_at": "2026-12-18T14:02:11Z",
  "last_progress_at": "2026-12-18T14:02:11Z",
  "phase": "tool",
  "liveness": "tree",
  "ask": {
    "id": "a-41",
    "kind": "approval",
    "text": "Bash: gradlew :wear:assembleDebug",
    "options": ["approve", "deny"],
    "held": true
  },
  "last_message": "I need to run the Wear build to check the manifest…",
  "reply_caps": ["approve", "deny", "open"],
  "open_url": "https://claude.ai/code/…",
  "rev": 118
}
```

| Field | Notes |
|---|---|
| `id` | `<harness>:<short native id>`; stable for the session's life |
| `title` | `basename(cwd)` + first 40 chars of the latest prompt |
| `label` | Face row name (D23): `basename(cwd)`, max 12 chars (ellipsis), overridable per session in relay config |
| `state` | one of the six brief states |
| `last_event_at` | last hook event (D9) |
| `last_progress_at` | last progress signal of any kind (section 3.3); a `stalled` session shows its age |
| `phase` | `model` / `tool` / `subagent` / `background` / null |
| `liveness` | `tree` (process sampling active) or `blind` |
| `ask` | present only in `needs_input`; `kind` ∈ `approval`, `choice`, `question`, `suspected_approval`; `allow_other` (default false) says whether a `choice` ask also takes a free-text answer (section 4.5) |
| `last_message` | text of the newest `agent` entry of the message history (section 4.6), same 500-char rule; from `last_assistant_message` where provided |
| `reply_caps` | subset of `text`, `approve`, `deny`, `choice`, `open` valid right now |
| `rev` | monotonically increasing per relay; receivers drop anything older than what they hold |

The **compact snapshot** sent to devices keeps, per session: `id`, `harness`, `state`, `state_since`, `last_event_at`, `last_progress_at`, `title`, `label`, `ask` (id, kind, text ≤ 200 chars, options), `reply_caps`, `open_url`, flags (`bg`, `long`, `blind`). `last_message` is included only for the session an alert is about. The message history (section 4.6) never rides in the snapshot or in a push.

### 4.2 Normalised events (relay-internal)

| Event | From (`claude` / `codex` / `antigravity`) |
|---|---|
| `session_start` | `SessionStart` / `SessionStart` / `SessionStart` |
| `prompt` | `UserPromptSubmit` / `UserPromptSubmit` / `PreInvocation` with new `lastUserInput` |
| `model_start`, `model_end` | — / `PreModelRequest`, `PostModelRequest` / `PreInvocation`, `PostInvocation` |
| `tool_start`, `tool_end` | `PreToolUse`, `PostToolUse(Failure)` / same / same |
| `ask` | `PermissionRequest`, `AskUserQuestion`, `Elicitation`, `Notification(permission_prompt|agent_needs_input)` / `PermissionRequest` / (heuristic) |
| `ask_resolved` | `PostToolUse`, `PermissionDenied` / `PostToolUse` / `PostToolUse` |
| `turn_end` | `Stop` / `Stop` / `Stop` |
| `error` | `StopFailure` / failed `PostModelRequest` / `Stop.error`; plus `process_exited` from the sampler |
| `interrupt` | `Interrupt` / `Interrupt` / `Stop.terminationReason` (value **[U]**) |
| `session_end` | `SessionEnd` / `SessionEnd` / — |
| `progress` | sampler signals P2–P7 (never leave the relay) |

### 4.3 Endpoints and cloud paths

**Relay, localhost only** (`Authorization: Bearer <AW_TOKEN>`):

| Endpoint | Caller | Purpose |
|---|---|---|
| `POST /v1/hook/{harness}` | harness hooks | Raw hook payload in; harness-specific hook output JSON out (empty `{}` unless a held reply applies) |
| `GET /v1/sessions` | local dashboard, debugging | Full session objects incl. liveness detail |
| `PATCH /v1/sessions/{id}` | local dashboard | Thresholds, snooze, `never_stall`, acknowledge |
| `GET /`, `GET /s/{id}` | browser on the PC | Local dashboard |

**RTDB** under `https://<db-host>/aw/<SECRET>/` (devices use plain HTTPS on `<path>.json` [S27]):

| Path | Written by | Read by | Content |
|---|---|---|---|
| `snapshot` | relay, on every device-visible change | devices (pull) | `{ rev, sent_at, presence, notifier, sessions: { <id>: compact } }` |
| `alive_at` | relay, every 5 min | devices (verify pull) | server timestamp; `0` on clean shutdown |
| `devices/<name>` | each device, on FCM token refresh | relay (at start + stream) | `{ kind: "phone"|"watch", fcm_token, updated_at }` |
| `inbox/<id>` | devices | relay (SSE stream; deleted after handling) | reply or control command (section 4.5) |
| `detail/<session_id>` | relay, on every new message, ask, error (removed with the session) | phone session screen, and the message fetch for the watch (pull on open, section 4.6) | `{ rev, cwd, last_message (500 chars), ask (full text, options), last_error, messages: [ up to 20 × { role, text, at, cut? } ] }` |
| `results/<id>` | relay | devices (via push, or `GET` if the push was missed); relay prunes after 1 h | `reply_result` |

**ntfy fallback mapping:** `snapshot`/`alert`/`result` messages → `down` topic; `inbox` commands → `up` topic; `alive_at` → a `ping` message every 5 min on `down`, checked with `poll=1&since=latest` [S28]; device registration is not needed.

### 4.4 Push messages (FCM data payload; same JSON as the ntfy message body)

```json
{ "t": "state",  "rev": "119", "snap": "{…compact snapshot…}" }
{ "t": "alert",  "rev": "119", "snap": "{…}", "session_id": "claude:0b9f6c1e",
  "kind": "needs_input", "title": "Claude needs approval", "body": "Bash: gradlew :wear:assembleDebug" }
{ "t": "result", "reply_id": "9a11…", "status": "delivered", "via": "hook_hold" }
{ "t": "pull",   "rev": "121" }
```

| `t` | FCM priority | Collapse | TTL | Device action |
|---|---|---|---|---|
| `alert` | high | none | 1 h | Apply snapshot, post/refresh the notification, refresh complications immediately, prefetch that session's messages (section 4.6) |
| `state` | normal | `aw_state` | 10 min | Apply snapshot, refresh complications under the budget in section 5.5 |
| `result` | high (it answers a user action) | none | 5 min | Show reply confirmation or failure |
| `pull` | as the change it stands for | as above | as above | `GET snapshot`; used when the snapshot does not fit the payload |

`alert.kind` ∈ `needs_input`, `done`, `stalled`, `error`. FCM data values are strings, so nested JSON is carried as a string field. Heartbeats and progress signals are never pushed.

### 4.5 Commands (device → relay, via `inbox/`)

```json
{ "type": "reply", "reply_id": "5d0c…", "session_id": "claude:0b9f6c1e",
  "ask_id": "a-41", "kind": "approve", "source": "watch_voice", "sent_at": "2026-12-18T14:03:02Z" }

{ "type": "reply", "reply_id": "9a11…", "session_id": "codex:7f3a",
  "kind": "text", "text": "yes, also run the lint task", "source": "watch_keyboard", "sent_at": "…" }

{ "type": "control", "reply_id": "c7e0…", "op": "snooze", "session_id": "codex:7f3a", "minutes": 30 }
{ "type": "control", "reply_id": "c7e1…", "op": "away", "value": true }

{ "type": "reply_result", "reply_id": "9a11…", "status": "delivered", "via": "hook_hold" }
```

| Field | Values |
|---|---|
| `kind` | `text`, `approve`, `deny`, `choice` (with `choice`: option label) |
| `op` | `snooze`, `ack`, `away`, `stall_after` (with `seconds`), `never_stall` |
| `source` | `watch_voice`, `watch_keyboard`, `phone` |
| `status` | `delivered`, `queued` (waiting for a hold/exit), `failed`, `expired` |
| `via` | `native`, `hook_hold`, `resume`, `none` |

**Choice answers that match no option.** A `choice` ask blocks the harness on that question, so a stray free-text reply has nowhere to go: no `Stop` hook is held, `resume` is invalid while the process lives, and it would sit `queued` until it expired. It is therefore never rerouted to the text tier.

| Step | Rule |
|---|---|
| Where free speech can occur | Bridged notification: `RemoteInput.setChoices(options)` with `setAllowFreeFormInput(ask.allow_other)`, so with `allow_other = false` only the option chips are offered. `SessionActivity`: option buttons plus a mic button |
| Matching (on the device, before sending) | Normalise case/punctuation, then accept in order: exact label; ordinal or number ("two", "second", "option 2"); a unique label that starts with or contains the spoken text. Ambiguous = no match |
| Match | Send `kind: "choice"` with the canonical label |
| No match, `allow_other = false` | Nothing is sent. The device shows "Pick an option" with the options as buttons and the heard text above them; the ask stays open |
| No match, `allow_other = true` | Confirm screen "Send as your own answer: '<text>'?"; on confirm send `kind: "text"` with the `ask_id`; the relay answers the held hook with the text as a custom answer |
| Relay check | A `choice` whose label is not in `ask.options` returns `failed` (`no_such_option`); the device shows the same "Pick an option" screen |

`allow_other` is set only for Claude `AskUserQuestion`, and only if spike K2 shows that a hook can return a free-text answer in `updatedInput.answers` **[U]**; until then it is `false` everywhere.

Rules: `reply_id` makes retries idempotent; commands older than 10 min (`sent_at`) are dropped as `expired`; a reply whose `ask_id` no longer matches the session's current `ask` returns `expired`; `queued` text replies expire after 10 min.

```text
route(reply r, session s):
    if r.kind in {approve, deny, choice}:
        if s.ask.held:                    return via native     # answer the held hook
        if claude and s.channel:          return via native     # channel permission relay
        return failed("answer on phone or at the desk")
    if r.kind == text:
        if claude and s.channel:          return via native     # channel message
        if s.stop_hook_held:              return via hook_hold
        if s.process_exited:              return via resume
        return queued                                           # until next Stop hold or exit
```

### 4.6 Message history

For reading messages on the watch and phone (visual-spec 6.3). The relay keeps, per session, the last 20 messages that the human typed or the agent said at the end of a turn. The watch shows the last 5, the phone session screen all 20.

```json
{ "role": "agent", "text": "Row 3 now shows +N more above three alerts. Next I need to run the Wear build to check the manifest.", "at": "2026-12-18T14:33:05Z" }
{ "role": "user",  "text": "(approved from the watch)", "at": "2026-12-18T14:38:10Z" }
```

| Field | Notes |
|---|---|
| `role` | `user` (a prompt typed in the harness, or a reply sent from the watch or phone) or `agent` (final text of a turn) |
| `text` | Plain text, 500 characters at most (UTF-16 units), normalised by the relay (below) |
| `at` | ISO-8601 UTC, relay clock at capture |
| `cut` | `true` only when the relay shortened the text; absent otherwise |

**Storage.** `detail/<session_id>/messages` is a JSON array, oldest first, 20 entries at most (the shape P0 already writes). The relay keeps the list in memory and in `state.json`, appends, drops the oldest beyond 20, and rewrites the array with one `PUT detail/<session_id>/messages.json` [S35] per new entry. A whole-array write is atomic and needs no key scheme or trim query; at 34 KB worst case it is cheap. The array is removed with the session. When a turn ends in an alert, the relay writes the array **before** it sends the push, so a device that fetches on the push sees the new entry.

**What is recorded.**

| Source | `role` | Text |
|---|---|---|
| Prompt typed in the harness | `user` | The prompt as submitted |
| End of a turn | `agent` | The final assistant message |
| Text reply sent from the watch or phone, once routed (`delivered` or `queued`) | `user` | The reply text. A hook-hold reply is not a user turn in the harness (section 2.3), so no prompt hook fires for it and the relay must add it |
| Approve / deny / choice sent from the watch or phone | `user` | `(approved from the watch)`, `(denied from the watch)`, or the option label (Q17) |
| Not recorded | — | Tool calls and their output, diffs, thinking, subagent messages, mid-turn assistant text, the ask itself (it lives in `ask`), errors (they go to `last_error`) |

A consecutive duplicate (same role and text) is dropped: Antigravity repeats `lastUserInput` on every hook.

**Where the text comes from.**

| | `claude` | `codex` | `antigravity` |
|---|---|---|---|
| User prompt | `UserPromptSubmit.prompt` [S1] **[V]** (slash commands arrive as typed) | `UserPromptSubmit.prompt` [S5] **[V]** | `lastUserInput`, a common field on every hook payload; recorded when it changes [S8] **[V]** |
| Agent reply at turn end | `Stop.last_assistant_message`. The docs say to use this field rather than reading `transcript_path`, because the transcript "isn't guaranteed to include the final message at Stop time on all versions" [S1] **[V]** | `Stop.last_assistant_message` ("Latest assistant message text, if available") [S5] **[V]**. Backup while the hooks are not yet trusted: `notify` payload `last-assistant-message` and `input-messages` [S33] **[V]** | **No hook field carries the reply text** [S8] **[V]**. `transcriptPath` names a `transcript.jsonl` [S8] **[V]**; its line format is not documented **[U]** (K15). Until K15 passes, Antigravity threads hold the user's prompts only |
| Agent text before an approval or question (mid-turn) | In no hook: `PermissionRequest` carries the tool name and input only [S1] **[V]**. Only by tailing `transcript_path`, a JSONL file whose format is undocumented and which is written asynchronously and may lag [S1] **[U]** (K15) | In no hook [S5] **[V]**. Only from `transcript_path` (may be null; its format "isn't a stable interface for hooks" [S5]) or the rollout files under `~/.codex/sessions/`, whose location and format were not confirmed **[U]** (K15) | Same file as above **[U]** (K15) |
| Failure text | `StopFailure`: `last_assistant_message` holds the API error string [S1] **[V]**; stored as `last_error` | failed `PostModelRequest.error` [S5]; stored as `last_error` | `Stop.error` [S8]; stored as `last_error` |

v1 records the **[V]** rows only. Mid-turn text is an upgrade gated by K15 and Q18. Without it, the context shown next to an approval is the user's prompt, the previous turn's reply and the ask text.

**Normalisation (relay, before storing).** Trim; collapse runs of blank lines; replace each fenced code block with `[code · N lines]`; strip Markdown emphasis, heading and link markers; then, if the text is longer than 500 characters, keep the first 320 and the last 175 joined by ` […] ` and set `cut`. The end is kept because a final message usually closes with the question or the next step. (P0 clips at the head only.)

**Fetch path, v1 (phone gateway).**

| Step | API | Detail |
|---|---|---|
| Watch opens a session's messages | local | Shows its cached copy at once, with `fetched_at` |
| Watch asks for a refresh | `MessageClient.sendRequest` on `/aw/msgs/get` with `{ session_id }` | On every open. Request/response exists; messages are not persisted or retried and need a connected node [S34] **[V]** |
| Phone fetches | HTTPS `GET detail/<session_id>/messages.json` [S27] | Keeps the last 5. REST also offers `orderBy="$key"&limitToLast=5` [S27] **[V]**, but filtered results come back in undefined order and their shape for an array is **[U]**; 20 small entries are fetched whole instead |
| Phone → watch | `DataClient` DataItem `/aw/msgs/<session_id>` = `{ session_id, fetched_at, messages }` with `setUrgent()` | DataItems persist, can be read offline and sync on reconnect; without `setUrgent()` delivery may wait up to 30 min [S34] **[V]**. The response to the request is only `ok` / `offline` / `not_found` |
| Prefetch | on every `alert` push the phone runs the same fetch for that session | Opening from the notification or the face shows fresh text without a wait |
| Failure | `TARGET_NODE_NOT_CONNECTED` [S34], `offline`, or no DataItem within 5 s | The watch keeps the cached copy and shows its age (visual-spec 6.3 rule 5) |
| Housekeeping | phone | Keeps `/aw/msgs/*` for the 8 most recently fetched sessions; deletes an item when its session is removed |

**K12 variant (watch-direct).** The wear app's `:cloud` client does the same `GET` itself and keeps the last 5 per session in its own store; no Data Layer. This is the path P0 uses.

**Phone session screen.** One `GET detail/<session_id>` on open; shows all 20.

**Budgets.**

| Quantity | Typical | Worst case | Limit |
|---|---|---|---|
| One entry | ≤ 0.6 KB (500 Latin characters plus about 80 bytes of JSON) | 1.7 KB (500 three-byte characters) | — |
| RTDB, one session (20 entries) | ≤ 12 KB | 34 KB | — |
| RTDB, 10 live sessions | ≤ 120 KB | 340 KB | 1 GB stored [S26] |
| RTDB download per month (about 100 fetches a day of one array) | ≈ 36 MB | ≈ 100 MB | 10 GB/month [S26] |
| Data Layer item `/aw/msgs/<id>` (5 entries) | ≤ 3 KB | 8.5 KB | 100 KB per DataItem [S34] **[V]** |
| Data Layer, all cached threads (8) | ≤ 24 KB | 68 KB | — |
| FCM payload | 0 | 0 | Messages are never put in a push, so the data-payload limit (section 1.1) is not touched |

**No face refresh from messages.** A new history entry, a message fetch or a `/aw/msgs/*` DataItem never calls `requestUpdate()` and never rewrites `/aw/state`. The face changes only when the state transition that came with the message changes it (section 5.5).

---

## 5. Watch side

### 5.1 Platform facts

| Fact | Status |
|---|---|
| Watch Face Format is required for installing any watch face on all Wear OS devices since January 2026; legacy code-based faces are not an option, sideloaded or otherwise | **[V]** [S11] |
| WFF versions: v4 needs Wear OS 6 (API 36), v5 needs Wear OS 7 (API 37) | **[V]** [S11] |
| Pixel Watch 3 received Wear OS 7 from June 2026 | **[U]** — press reports [S19]; confirm with `adb shell getprop ro.build.version.sdk` |
| WFF package must be resource-only (`android:hasCode="false"`) and a **separate** package from app logic | **[V]** [S12] |
| A WFF `ComplicationSlot` can default to a third-party data source: `DefaultProviderPolicy primaryProvider="<component name>"` with a system fallback | **[V]** [S14] |
| WFF complication types and exposed fields: `SHORT_TEXT`, `LONG_TEXT`, `RANGED_VALUE` (with `RANGED_VALUE_COLORS`), `GOAL_PROGRESS`, `WEIGHTED_ELEMENTS` (colors + weights), `MONOCHROMATIC_IMAGE`, `SMALL_IMAGE` (+ `_AMBIENT` variants), `PHOTO_IMAGE` | **[V]** [S14b] |
| Push updates: `UPDATE_PERIOD_SECONDS = 0` + `ComplicationDataSourceUpdateRequester.requestUpdate()`; guidance is no more than once per 5 min on average; periodic minimum is 300 s; updates come less often in ambient or off-wrist | **[V]** [S13]. Whether the average is enforced by throttling is **[U]** |
| Time-dependent text (`TimeDifferenceComplicationText`) counts up/down without data-source updates; timeline data sources switch entries by time on their own | **[V]** [S13] |
| A watch's traffic is proxied through the phone over Bluetooth when connected, else Wi-Fi/LTE; FCM is the recommended push path for watches and works with Doze | **[V]** [S16] |
| FCM delivery latency to a wear app in ambient / over the Bluetooth proxy | **[U]** (spike K12) |
| Phone notifications are bridged to the watch by default; ongoing and local-only ones are not; `setDismissalId` syncs dismissal; a standalone wear app plus a phone app can duplicate notifications unless bridging is configured | **[V]** [S15][S16] |
| `RemoteActivityHelper.startRemoteActivity` opens `ACTION_VIEW` + `CATEGORY_BROWSABLE` + data URI on the phone; extras are stripped | **[V]** [S18] |
| Tiles remain supported on Wear OS 7 (ProtoLayout 1.4 / Tiles 1.6); Wear Widgets are the announced successor | **[V]** [S20] |
| Display 320 ppi AMOLED LTPO, both sizes; battery 307 mAh (41 mm) / 420 mAh (45 mm) | **[V]** [S21] |
| Pixel resolution per size | **[U]** — not confirmed by a source; D6 fixes the canvas at 456 units with 41 mm = 408 px derived. WFF coordinates scale [S12]. Confirm with `adb shell wm size` |
| Colouring WFF elements directly from complication values via expressions | **[U]** — v4 colour transforms are reported to accept complication colour lists [S22]; this is D3's primary approach and spike K1 decides it |

### 5.2 Module layout

| Gradle module | Package | Contains |
|---|---|---|
| `:protocol` | — | Kotlin data classes + kotlinx.serialization for section 4; shared by relay, phone, wear |
| `:cloud` | — | Tiny HTTPS client for the RTDB paths (get snapshot, get `alive_at`, put device, put command) and the snapshot/`rev` store; shared by `:phone` and `:wear` so K12 is a wiring change, not a rewrite |
| `:relay` | — | Windows relay (section 7.4) |
| `:phone` | `dev.agentwatch` | `FirebaseMessagingService`, notification builder + reply receiver, Data Layer writer, verify-pull worker, message fetch for the watch (section 4.6), session screen (open-on-phone target) |
| `:wear` | `dev.agentwatch` (same id and signing key as `:phone`, required for Data Layer) | Complication data sources, Tile, session list + session messages + reply activity, `WearableListenerService`; behind a build flag: own `FirebaseMessagingService` + verify-pull worker (K12) |
| `:face` | `dev.agentwatch.face` | WFF v4 resources only: `res/raw/watchface.xml`, `res/xml/watch_face_info.xml`, preview |

`:wear` components:

| Component | Type | Job |
|---|---|---|
| `SessionSyncService` | `WearableListenerService` | Receives the `/aw/state` DataItem; stores it (DataStore); decides which complications to refresh. Also receives `/aw/msgs/*` (section 4.6), which never refresh a complication |
| `WatchPushService` (K12 only) | `FirebaseMessagingService` | Same job as `SessionSyncService` but fed by FCM; posts watch-local notifications |
| `AttentionRowSource` ×3 (`row0..row2`) | `SuspendingTimelineComplicationDataSourceService`, `LONG_TEXT` | One per face row (D21, D22). `title` = session `label`; `text` = harness name + state word; `monochromaticImage` = state glyph; age via `TimeDifferenceComplicationText` from `state_since` (`last_progress_at` for stalled); `contentDescription` = full sentence. Empty slot = `NoDataComplicationData`. Row 2 becomes "+N more" when alerts > 3. Tap opens that session. The face also needs the row kind in a form it can branch on (quiet rows, NO LINK banner, suspected approval): visual-spec 8.1 lists the options, K1 picks |
| `SummarySource` | timeline source, `SHORT_TEXT` | "2 working · 1 done" line; tap opens the session list |
| `SessionRingSource` | timeline source, `WEIGHTED_ELEMENTS` | Thin rim ring: always six elements of equal weight, one per berth, colour by state class (alert / working / quiet), transparent for an empty berth |
| `StatusImageSource` | timeline source, `SMALL_IMAGE` | D3 fallback: bitmap pips with an ambient variant |
| `AgentTileService` | Tile | visual-spec layout (D7): attention strip, two rows, "All N" |
| `SessionActivity` | Compose for Wear | Full session list (Away toggle in the footer, D7); per-session messages (last 5, section 4.6) with the open ask pinned at the bottom; Reply / Approve / Deny / Open on phone (visual-spec 6.2–6.4) |
| `ReplyLauncher` | uses `androidx.wear.input` `RemoteInputIntentHelper` | Opens the system input picker (voice or keyboard), then sends the command |

### 5.3 Sync paths

**v1 baseline (phone gateway):**

| Path | API | Content |
|---|---|---|
| Push → phone | FCM data message | Section 4.4 |
| Phone → watch state | `DataClient` DataItem `/aw/state`, sent with `setUrgent()` (without it sync may wait up to 30 min [S34]) | Compact snapshot + `synced_at`, `rev`, `link` (`ok` / `no_relay` / `no_network`) |
| Watch → phone command | `MessageClient` `/aw/cmd` | Command JSON (section 4.5) |
| Phone → cloud command | HTTPS `PUT inbox/<reply_id>.json` | Same JSON; retried with backoff while `sent_at` is under 10 min old |
| Result → watch | FCM `result` → `MessageClient` `/aw/result` | For the confirmation |
| Watch → phone message request | `MessageClient.sendRequest` `/aw/msgs/get` | `{ session_id }`; section 4.6 |
| Phone → watch messages | `DataClient` DataItem `/aw/msgs/<session_id>`, `setUrgent()` | Last 5 messages + `fetched_at`; never triggers a complication refresh |
| Verify pull | WorkManager on the phone (section 1.3) | Rewrites `/aw/state` with fresh `synced_at` and `link` |

The phone writes `/aw/state` when the watch-visible projection changes, and after every verify pull. No foreground service, no socket.

**K12 variant (watch-direct):** the wear app receives FCM itself, keeps the snapshot locally, runs the verify pull itself (30 min cadence when all idle, to limit network wakes), and `PUT`s commands directly. Data Layer is then unused; the phone app only hosts the session screen. Messages are fetched by the watch itself (section 4.6).

### 5.4 Face layout and state rendering

Governed by `visual-spec.md` and DECISIONS D1–D6 and D20–D23; this spec only states the technical mapping.

| Item | Rule |
|---|---|
| Slots (D21, D22; supersedes D4) | Three attention-row slots, one summary slot, one ring slot, all fixed to our sources via `DefaultProviderPolicy`; time, date, heart rate, battery are native WFF elements. A new face layout reuses these sources unchanged |
| Row data (D23) | Session `label` + harness spelled out + state word + age; the harness id travels in the snapshot, so no row ever shows only a two-letter mark when it has room for the name |
| Canvas (D6) | 456 units master |
| Agent layer, primary (D3, D22) | WFF-drawn rows, summary line and ring from the five slots above. Carriage per visual-spec 8.1: `LONG_TEXT` with fixed-width packing as in P0, or `RANGED_VALUE` with the row kind as a number; `WEIGHTED_ELEMENTS` for the ring [S14b] |
| Agent layer, fallback (D3) | `StatusImageSource` bitmap pips rendered in the data source, with `SMALL_IMAGE_AMBIENT` outlines for ambient |
| Urgency order (D1) | `needs_input` > `stalled` > `error` > `done` > `working` > `idle`, everywhere |
| Colours (D20, supersedes D2) | visual-spec 2.7 tokens only |
| Harness names (D23) | `CLAUDE`, `CODEX`, `ANTIGRAVITY` spelled out; the two-letter marks of D5 only where space forces it |
| `stalled` age | Count-up from `last_progress_at` (D9) via `TimeDifferenceComplicationText` |
| NO LINK | Timeline default entry (section 1.3) |
| Tap | A row slot opens that session's messages; the summary slot, a "+N more" row and the NO LINK row open the session list (visual-spec 5) |

### 5.5 Complication update strategy

| Rule | Detail |
|---|---|
| Push only | `UPDATE_PERIOD_SECONDS = 0`; updates requested from `SessionSyncService` / `WatchPushService` |
| Update only on visible change | A refresh is requested only if what the face draws changes. Progress signals, `last_message`, and phase changes never trigger one |
| Messages never refresh the face | A new history entry, a message fetch or a `/aw/msgs/*` DataItem requests nothing (section 4.6) |
| Urgent transitions go immediately | → `needs_input`, → `stalled`, → `error`, → `done`, and leaving any of those; link state changes |
| Non-urgent transitions are coalesced | `idle ↔ working`, session add/remove: batched, at most one request per 5 min |
| Budget | Token bucket: burst 6, refill 1 per 5 min. When empty, urgent updates still go out and are counted; if the day's count exceeds 250 the app logs it for tuning |
| Elapsed time | `TimeDifferenceComplicationText`; the system ticks it |
| Link loss | Timeline expiry at `synced_at + 25 min` (40 min all-idle) → NO LINK entry; a successful verify pull pushes the expiry out without a visible change |
| Expected volume | A day with 10 sessions and ~40 attention transitions ≈ 80–120 requests, under the 288/day that "one per 5 min on average" allows |

### 5.6 Notifications (v1: posted on the phone, bridged; D8)

| Alert | Channel importance | Actions | Notes |
|---|---|---|---|
| `needs_input` (approval) | high | Approve, Deny, Reply (`RemoteInput`), tap = open on phone | Actions shown only if in `reply_caps` |
| `needs_input` (choice) | high | Reply with `RemoteInput.setChoices(options)`, free-form input off unless `ask.allow_other`; tap = open | Non-matching speech: section 4.5 |
| `needs_input` (question / suspected) | high | Reply (`RemoteInput`, free-form); tap = open | |
| `done` | default | Reply (`RemoteInput`), tap = open | Body = `last_message` |
| `stalled` | high | Snooze 30 min, tap = open | Body says how long without progress |
| `error` | high | tap = open | Body = error type |

- Every high-priority FCM message results in one of these visible notifications, which keeps the app clear of FCM deprioritization [S23].
- One notification per session (`tag = session id`), updated in place; cancelled when the state leaves the alerting set. `setDismissalId(session id + state_since)` keeps phone and watch dismissal in sync [S15].
- On the watch, a bridged `RemoteInput` action opens the system input picker (voice or keyboard), and the notification's content intent runs on the phone. Exact presentation on Wear OS 7 is **[U]** (spike K3).
- Watch-local notifications with distinct haptic patterns are v1.1 (D8); they arrive for free if K12 is adopted, in which case the phone stops posting (`notifier: "watch"`).

### 5.7 Ambient behaviour

| Aspect | Behaviour |
|---|---|
| Face | WFF `Variant mode="AMBIENT"` per visual-spec; agent slots kept |
| Agent slots | Ambient-safe rendering (outlines; `SMALL_IMAGE_AMBIENT` in the fallback) |
| Update latency | Update requests arrive less often in ambient [S13] **[V]**; how much later a pushed update is drawn is **[U]** (spike K1) |
| Alert path in ambient | The notification (haptic) is the real-time signal; the face is the persistent one |
| Wear app screens | On Wear OS 6 and higher an app that targets SDK 36 or newer is always-on: it stays visible, dimmed, updated about once a minute, until the system returns to the face [S36] **[V]**. The messages screen hides message text while ambient (visual-spec 6.3 rule 6) |

### 5.8 Battery budget (estimate, unmeasured)

| Cost | v1 (phone gateway) | K12 (watch-direct) |
|---|---|---|
| State deliveries | 100–150 Data Layer items/day, < 1 s wake each: < 0.5 % | 150–400 FCM messages/day, radio via Bluetooth proxy: **unknown**, guess 1–2 % |
| Complication re-render | 80–120/day: < 0.5 % | same |
| Alert notifications | 30/day, haptic + ~8 s screen: 1–2 % | same |
| Verify pulls | on the phone: 0 on the watch | 50–100 small HTTPS requests/day: guess < 1 % |
| Message fetches (section 4.6) | on open and on alert: 40–100 Data Layer items/day of ≤ 3 KB: guess < 0.3 % | the same number of small HTTPS `GET`s: guess < 0.5 % |
| **Target** | **≤ 3 % per day** on the 41 mm (307 mAh) | **≤ 5 % per day**; above that, stay on v1 |

These are reasoned guesses, not measurements. Acceptance is by `adb shell dumpsys batterystats` over a normal working day (spike K9).

---

## 6. "Open on phone"

The relay is no longer reachable from the phone, so the generic fallback target is the **phone app's session screen**, which renders from the snapshot and sends commands through `inbox/` like the watch does.

| Harness | Preferred target | Lands on | Requires | Fallback |
|---|---|---|---|---|
| `claude` | `https://claude.ai/code/<session-id>` [S2b] | The live session in the Claude Android app or browser; can send messages, answer permission prompts and questions | Remote Control enabled for that session and a claude.ai subscription [S2b] **[V]**. Relay learning the id from the hook environment is **[U]** (spike K8) | Phone app session screen |
| `codex` | Phone app session screen `agentwatch://s/<id>` | State, last message, reply box, approve/deny when held | Phone app installed | ChatGPT mobile app's Codex remote view, opened manually. A per-session link for CLI sessions is **[U]** [S6c] |
| `antigravity` | `https://antigravity.google.com/r/<instance-id>?p=c%2F<conversationId>` [S10] | The conversation in Antigravity's web remote; can prompt, approve, answer | Remote Control on and same Google account [S10] **[V]**. Building the link from a configured `instance-id` + hook `conversationId` is **[U]** (spike K8) | Phone app session screen |

### 6.1 The fallback target: in-app session screen

Used for every `codex` session, and for `claude` / `antigravity` whenever the relay has no vendor link (Remote Control off, or K8 fails). The PC is never contacted directly.

| Aspect | Decision |
|---|---|
| What it is | A screen in the phone app (`agentwatch://s/<id>`), built from the locally stored snapshot plus one `GET detail/<session_id>` on open |
| Shows | Harness name, title, `cwd`, state and age, time since last progress, the last 20 messages (section 4.6), the open ask in full, last error |
| Actions | Exactly what `reply_caps` allows: Approve / Deny / option buttons / text box, plus Snooze and Acknowledge, sent through `inbox/` like watch replies. With no caps it is read-only and says "answer at the desk" |
| Not shown | Tool calls, tool output, diffs, mid-turn text. It is a status-and-reply page with the recent prompts and replies, not a remote terminal |
| Offline / NO LINK | Renders the cached snapshot with its age and the link state; actions disabled |
| K12 variant | The phone app is still installed for this screen; it needs no FCM, it pulls on open |
| Rejected: web page on Firebase Hosting reading the database | Would work without the app, but the secret would have to ride in the URL, it adds a second client and a deploy step, and the phone app is installed anyway |

### 6.2 Mechanics

- From a notification: the content intent opens `open_url` on the phone; bridged notifications run it on the phone.
- From the Tile or `SessionActivity`: `RemoteActivityHelper.startRemoteActivity(ACTION_VIEW + CATEGORY_BROWSABLE, uri)` [S18]. The API is documented for a data URI with `CATEGORY_BROWSABLE`; that a custom `agentwatch://` scheme is delivered is **[U]** (checked in K3). If not, the phone app claims an `https` app-link style URL on a domain the human controls, or the target is limited to vendor links.
- The relay sets `open_url` to the vendor link when it knows one, otherwise to `agentwatch://s/<id>`.
- The session screen is the only phone UI besides settings. The local dashboard (section 1.1 item 9) is for the desk only.

---

## 7. Build and deploy

### 7.1 Firebase project (once, ≈ 20 min)

| Step | Action |
|---|---|
| Project | Create a Firebase project on the Spark (free) plan [S26] |
| Android app | Register package `dev.agentwatch`; download `google-services.json` into `:phone` and `:wear` |
| Database | Create a Realtime Database; set the rules from section 1.1 item 6; note the database URL |
| Secret | Generate a 32-byte random path segment; it goes into `relay.toml` and into the phone/wear app settings (typed once or scanned as a QR shown by the local dashboard) |
| Service account | Project settings → Service accounts → generate a private key [S25]; save as `%APPDATA%\agent-watch\service-account.json`, readable by the current user only. This file can send pushes and read/write the database: keep it out of any repo |
| ntfy fallback (optional) | Pick the two topic names; no account needed |

FCM needs Google Play services on the device, not Play Store distribution; sideloaded debug builds receiving FCM is expected to work but is confirmed in K7/K12 **[U]**.

### 7.2 Android (no Play Store)

| Step | Command / action |
|---|---|
| Watch: enable ADB | Settings → System → About → tap Build number ×7; Developer options → ADB debugging + Wireless debugging |
| Pair and connect | `adb pair <ip>:<pair-port> <code>` then `adb connect <ip>:<debug-port>` |
| Build | `gradlew :phone:assembleDebug :wear:assembleDebug :face:assembleDebug` (same debug keystore for `:phone` and `:wear`) |
| Install | `adb -s <phone> install -r phone-debug.apk`; `adb -s <watch> install -r wear-debug.apk`; `adb -s <watch> install -r face-debug.apk` |
| Activate face | Long-press the current face → pick "Agent Watch"; or run the `:face` watch-face run configuration from Android Studio, which installs and sets it active [S12] |
| First run | Phone app: enter database URL + secret, grant notification permission (required: without it FCM deprioritizes our high-priority messages [S23]). Open the wear app once so the data sources register. Each app writes its FCM token to `devices/<name>` |
| Verify | Local dashboard shows the registered devices; "Send test alert" button pushes one. `adb -s <watch> shell getprop ro.build.version.sdk` (expect ≥ 36), `adb -s <watch> shell wm size` |

Wireless-debugging ports change on reconnect; a `deploy.ps1` script takes the two serials as parameters and runs the install lines. No battery-optimisation exemption is needed (no background service).

### 7.3 Harness hooks

`install-hooks.ps1` (idempotent, shows a diff before writing, never overwrites unrelated keys):

| Target file | Change |
|---|---|
| `%USERPROFILE%\.claude\settings.json` | Merge the `hooks` entries from section 2.2 |
| `%USERPROFILE%\.codex\hooks.json` | Merge hook entries; print "run `/hooks` in Codex once to trust them" |
| `%USERPROFILE%\.gemini\config\hooks.json` | Merge hook entries |
| User environment | `AW_TOKEN` (random 32 bytes, generated once), also written to `relay.toml` |

These are the human's global agent configs, so the script only runs when the human runs it, and an `-Uninstall` switch removes exactly what it added.

### 7.4 Relay on Windows

| Item | Choice |
|---|---|
| Runtime | Kotlin/JVM + Ktor (recommended: shares `:protocol` with the apps; Firebase Admin SDK for Java covers FCM send and the RTDB listener; JNA for the Win32 calls in section 3.2). Open question Q1 |
| Config | `%APPDATA%\agent-watch\relay.toml`: `transport = "firebase" | "ntfy"`, database URL, secret, service-account path, ntfy topics, thresholds, `watch_paths`, Antigravity instance id |
| State | In-memory, with a JSON snapshot written on change to `%APPDATA%\agent-watch\state.json` for restart recovery |
| Network | Listens on `127.0.0.1:8765` only. Outbound HTTPS to `fcm.googleapis.com`, the RTDB host, `oauth2.googleapis.com` (or `ntfy.sh`). No inbound firewall rule |
| Offline behaviour | Hooks, liveness and hook-hold keep working locally; pushes queue (latest snapshot only, alerts up to 20) and flush when the connection returns |
| Autostart | Task Scheduler task "At log on" for the current user, run only when logged on, no elevation: `schtasks /Create /TN AgentWatchRelay /SC ONLOGON /RL LIMITED /TR "<path>\relay.cmd"`. A logon task (not a service) is required so presence detection and process sampling run in the user's session |
| Privileges | Process sampling needs only `PROCESS_QUERY_LIMITED_INFORMATION` on same-user processes [S30]; no elevation |
| Logs | Rolling file in `%LOCALAPPDATA%\agent-watch\logs`, including a per-session liveness trace (signals per minute) for tuning |
| Optional Claude channel shim | A ~100-line Node MCP stdio server (`agentwatch`) registered in `~/.claude.json`, bridging `notifications/claude/channel*` to the relay over localhost. Built only if spike K4 passes |

---

## 8. Risks and feasibility spikes (ranked)

| # | Risk | Why it matters | Cheap deciding test | If it fails |
|---|---|---|---|---|
| K1 | A WFF face cannot draw the agent ring/hero from our complication values (D3 primary), or pushed updates arrive too late (interactive or ambient) | Hard requirement 1 depends on it | Minimal `:face` with the two agent slots defaulting to stub data sources; stub flips values on an `adb shell am broadcast`. Test both the WFF-drawn variant and the bitmap fallback; measure broadcast → pixels with the screen on and in ambient, 20 trials each | Use the bitmap fallback; if latency is the problem, lean on notifications and make the Tile the overview |
| K13 | Process-tree liveness does not work as designed: harness PID attribution through the TCP owner table fails for some harness, loopback-peer discovery misses the Gradle daemon, I/O counters do not reflect network reads, or the harness's own activity pollutes the signals | The whole D15 answer rests on it | Console tool that, given a PID, logs P3–P6 every 15 s. Run it against: (a) a real 20-min Gradle build started by each harness, (b) `ping -t` style idle-wait, (c) a `curl` to a blackholed address (hang), (d) a long model response with no tools, (e) one task inside WSL. Check signals separate (a)/(d) from (c) | Fall back to `blind` mode with a 30-min tool threshold plus `watch_paths`; per-session `never_stall` |
| K7 | FCM is late or dropped: high-priority messages delayed on a dozing phone, sideloaded build not receiving, deprioritization kicking in | Notifications are the real-time path | Relay stub sends one high-priority alert every 10 min for 3 h to a phone left idle and unplugged; log send time, receive time, `getPriority()` vs `getOriginalPriority()` [S23]. Repeat with normal priority to learn the Doze deferral that section 1.3 must tolerate | Switch `transport` to ntfy (K14); or keep Firebase and widen the NO LINK windows |
| K12 | FCM direct to the wear app is slow, unreliable in ambient, or costs too much battery | Decides whether the phone gateway can be dropped | Stub wear app with `FirebaseMessagingService`; 30 high-priority and 30 normal messages over 3 h, watch worn, phone connected, then phone away on Wi-Fi; log latency; `batterystats` for the period | Stay on the v1 phone gateway (nothing else changes) |
| K2 | Hook-hold misbehaves: a held `Stop`/`PermissionRequest` hook blocks the local UI badly, the reply is ignored, or timeouts cut it short | It is the baseline free-text and approval path for all three harnesses | 20-line Python HTTP server that sleeps 60 s then returns the decision JSON. For each harness: trigger an approval and a turn end; observe the local UI during the wait, whether Esc/typing releases it, and whether the returned `reason` is acted on | Approvals: notify-only + open-on-phone. Free text: Channel (Claude), `resume` after exit, open-on-phone |
| K3 | Bridged notifications lose the `RemoteInput` action, lack voice/keyboard choice, or lag; `agentwatch://` links are not delivered by `RemoteActivityHelper` | Hard requirement 3 | Phone stub app posts one notification with Approve/Deny + `RemoteInput`; check on the watch: latency (10 trials), input picker options, reply delivered. From a stub wear activity, open `agentwatch://s/x` and an https URL on the phone | Watch-local notifications from the wear app; https link instead of custom scheme |
| K4 | Claude Channel path is unusable day to day (flag dialog every launch, preview breakage, not in Desktop) | Only route for free text into an idle Claude session while at the desk, and for mid-turn text | Run the docs' `webhook.ts` example with `--dangerously-load-development-channels server:webhook`; `curl` a message into an idle session and during a turn; test the permission relay verdict; try the same from the Desktop app | Drop the shim; Claude free text = hook-hold + Remote Control |
| K5 | Antigravity: no reliable `needs_input` signal; `Stop` hold limited by hook timeout; `reason` as system message ignored | Antigravity would be notify-finish + stall only | Log every hook payload for a session that hits an approval prompt; look for any field or transcript line that marks "waiting"; check whether "no child process yet" separates approval-wait from a running command. Set a `Stop` hook `timeout` of 600 and see if it is honoured | Mark Antigravity needs-input as "suspected" only; rely on its Remote Control PWA for approvals |
| K14 | ntfy fallback client is not viable: broadcast from the ntfy app does not reach our receiver, delivery lags without instant delivery, ntfy.sh limits bite | The fallback would exist only on paper | Subscribe the ntfy app to a test topic; register the receiver in a stub app; publish every 10 min for 2 h with the phone idle; count and time deliveries; note any HTTP 429 | Own foreground-service stream (option B); if that is unacceptable, Firebase is the only transport |
| K6 | Codex has no way to take text mid-turn or when idle at the desk | Codex reply stays away-only | Start `codex app-server --listen ws://127.0.0.1:<port>`, attach the TUI with `codex --remote`, connect a second client, call `turn/start` on the TUI's thread; see whether the TUI shows it and stays consistent [S7] | Keep hook-hold + `exec resume`; no further work |
| K8 | Vendor deep links cannot be built automatically (Claude bridge id not exposed to hooks; Antigravity instance id) | Open-on-phone degrades to the phone app session screen | Dump hook env/headers with Remote Control on and compare with the URL shown by `/remote-control` in each harness | Session screen is the target; vendor link is added manually or omitted |
| K9 | Battery cost above budget | Daily-wear acceptability | `dumpsys batterystats` A/B over two working days, for v1 and (if adopted) K12 | Fewer non-urgent pushes; longer verify-pull interval; stay on v1 |
| K10 | Stall alerts are still wrong too often (either direction) after K13 | The headline feature becomes noise or misses real hangs | Run the relay alone for three working days with the liveness trace on; the human labels each stall alert true/false and lists hangs it missed | Tune floors and `stall_after_s`; add per-project `watch_paths` |
| K11 | Windows `cmd.exe`/`curl.exe` stdin piping from hooks mangles payloads (quoting, encoding) | Codex and Antigravity events lost | Hook that pipes to `curl --data-binary @-` against a server that validates JSON; include a prompt with quotes and non-ASCII | Ship a tiny `aw-hook.exe` (or `node aw-hook.js`) that forwards stdin |
| K15 | Message text beyond the hook fields cannot be read reliably: transcript and rollout files have undocumented formats that may change or lag the hooks, and Antigravity's `transcript.jsonl` may not hold the reply text at all (section 4.6) | Antigravity threads stay prompt-only; no harness shows what the agent said just before an approval | With hook logging on, run one session per harness that ends a turn and hits one approval. Tail the file named by `transcript_path` / `transcriptPath` (and Codex `~/.codex/sessions/**/rollout-*.jsonl`): does the assistant text appear, in which field, and how long after the hook? Repeat after one harness update | Hook fields only (the v1 baseline); Antigravity replies are read on the phone through its Remote Control |

Suggested order: K1, K13, K7 and K12 first (they decide the face, the stall definition and the device topology; all four are stub-sized), then K2 and K3, then build the relay with the Firebase transport and the phone app, then K10 during real use, then K4–K6, K8, K14, K15 as upgrades.

---

## 9. Non-goals

1. No cryptography, signing, device pairing, per-device keys, Firebase Auth, or end-to-end encryption. One shared secret.
2. No always-on VPN (Tailscale or otherwise), no inbound ports on the PC, no always-on socket held by our phone or watch apps on the primary transport.
3. No cloud code: no Cloud Functions, no Blaze plan, no server of our own. The cloud is a push service and a small JSON store.
4. No Play Store distribution, no release signing pipeline, no other watches or phones, no iOS.
5. No multi-user or multi-PC support. One relay, one phone, one watch.
6. No terminal keystroke injection, no PTY wrapper around the CLIs, no screen scraping.
7. No Codex App Server proxying in v1 (only evaluated as spike K6).
8. No remote shell and no starting new agent sessions from the watch. Replies go only to existing sessions.
9. No legacy (code-based) watch face. No Wear Widgets in v1 (Tile only).
10. No coverage of cloud-hosted agent sessions (Claude Code on the web, Codex cloud, Antigravity remote agents); local sessions on the dev PC only.
11. No transcript viewer. The watch shows the last 5 messages of a session and the phone the last 20 (prompts and final replies, 500 chars each, section 4.6); no tool calls, tool output, diffs or streaming.
12. No guarantee that a free-text reply reaches an idle interactive session while the human is at the desk, except through the Claude Channel when enabled.
13. No detection of busy-loop hangs, and no visibility into processes inside WSL/containers beyond what section 3.7 states.
14. No remote access to the relay dashboard.

---

## 10. Open questions for the human

| # | Question | Default if unanswered |
|---|---|---|
| Q1 | Relay language: Kotlin/JVM (shared models, Firebase Admin SDK for Java, one toolchain) or Node/TypeScript (lighter process, same runtime as the optional Claude channel shim)? | Kotlin/JVM |
| Q2 | Transport pick (D14): Firebase primary, ntfy fallback, as argued in section 1.2. OK to create a Firebase project and keep a service-account key file on the PC? | Yes |
| Q3 | Is hook-hold acceptable, i.e. agents pause at turn end/approval for up to `hold_max_s` when you are away from the keyboard, and release when you touch it? | Yes, with the defaults in section 2.4 |
| Q4 | May the install script edit your global `~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.gemini/config/hooks.json` (diff shown first)? | Script prints the snippets; you paste them |
| Q5 | Are you willing to launch Claude Code CLI sessions with the development-channel flag (extra confirmation dialog per launch) for true message injection? | No; hook-hold + Remote Control only |
| Q6 | Do you already use Claude Remote Control and Antigravity Remote Control, and can they be left on for all sessions (needed for vendor deep links)? | Assume no; phone app session screen is the open-on-phone target |
| Q7 | Which watch size (41 or 45 mm) and which Wear OS version is it on today? | 456-unit canvas (D6), WFF v4 |
| Q8 | Should `done` alerts buzz the watch, or only `needs_input`, `stalled`, `error`? | All four buzz; `done` at default importance |
| Q9 | Is the Codex desktop app in use, or only the CLI? | CLI only |
| Q10 | **Data in the cloud:** session titles (folder name + first 40 chars of the prompt), the last assistant message (500 chars) and approval text (commands, file paths) will pass through Google (or ntfy.sh, cached 12 h). Acceptable, or should the relay send only state + counts and keep text off the wire (which removes on-watch context for approvals)? | Send text |
| Q11 | If K12 passes, do you want the watch-direct topology (no phone gateway, watch-local notifications, somewhat more watch battery) or keep the phone in the loop? | Adopt watch-direct if it meets the 5 %/day budget |
| Q12 | Do your agents run work inside WSL or containers often? Process-tree liveness cannot see into them (section 3.7) | Assume rarely; use `watch_paths` where needed |
| Q13 | Stall window: 10 minutes with no progress signal of any kind. Shorter (5) for faster warning, or longer? | 600 s |
| Q14 | NO LINK takes up to ≈ 27 min to show after the PC sleeps or the relay dies. Is that fine, or should verify pulls run more often (more phone/watch wake-ups)? | Fine |
| Q15 | For the ntfy fallback: ntfy.sh public server, or do you have a host you would self-host on? | ntfy.sh |
| Q16 | **Message history in the cloud:** the last 20 prompts and final replies of each session (500 chars each) are stored in the database until the session is removed, up to 12 h after it goes idle (section 4.6). Covered by D19, or should prompts be left out, or secret-looking strings masked? | Store both, no masking |
| Q17 | Should approvals, denials and choices sent from the watch appear in the thread as short notes such as `(approved from the watch)`? | Yes |
| Q18 | If spike K15 passes: read agent text from the harness transcript files (Antigravity replies; what the agent said just before an approval)? It ties the relay to undocumented file formats | Yes for Antigravity replies, no for mid-turn text |

---

## 11. Sources (all accessed 2026-12-18)

| Ref | URL | Used for |
|---|---|---|
| S1 | https://code.claude.com/docs/en/hooks | Claude Code hook events, payloads, HTTP hooks, timeouts, decisions, Desktop/cloud applicability, notification timing |
| S2 | https://code.claude.com/docs/en/headless | `claude -p`, `--resume`, permission behaviour in non-interactive runs |
| S2b | https://code.claude.com/docs/en/remote-control | Remote Control start modes, session URL, push notifications, limits |
| S3 | https://code.claude.com/docs/en/channels | Channels overview, research-preview status, flags, plan availability |
| S4 | https://code.claude.com/docs/en/channels-reference | Channel contract, notification format, permission relay, development flag limits |
| S5 | https://learn.chatgpt.com/docs/hooks.md (redirect target of https://developers.openai.com/codex/hooks.md) | Codex hook events, payloads, decisions, timeouts, Windows paths, trust review |
| S6 | https://codex.danielvaughan.com/2026/04/13/codex-cli-notification-pipeline-osc9-hooks-alerts/ (third-party; via search summary) | Codex legacy `notify` payload and event coverage — third-party; the payload is now confirmed by S33 |
| S6b | https://developers.openai.com/codex/noninteractive (via search summary; direct fetch of the `.md` returned 404) | `codex exec resume <SESSION_ID>` / `--last` |
| S6c | https://openai.com/index/work-with-codex-from-anywhere/ and https://9to5mac.com/2026/05/29/chatgpt-for-ios-can-now-start-codex-work-on-windows/ (via search summary) | Codex remote control from ChatGPT mobile; Windows support — **press-level, CLI coverage unverified** |
| S7 | https://learn.chatgpt.com/docs/app-server.md | Codex App Server transports, experimental WebSocket, `turn/start`, `turn/steer`, approval requests, thread status |
| S8 | https://antigravity.google/docs/hooks.md | Antigravity hook events, payloads, decisions, config locations, timeouts, client applicability |
| S9 | https://antigravity.google/docs/cli/headless.md and https://www.antigravity.google/docs/cli/commands/resume | `agy -p`, `--conversation`, `--continue`, output formats, conversation ids |
| S10 | https://antigravity.google/docs/cli/remote-control | Antigravity Remote Control, per-conversation link format, daemon, PWA notifications |
| S11 | https://developer.android.com/training/wearables/wff | WFF required since Jan 2026; version ↔ Wear OS mapping |
| S12 | https://developer.android.com/training/wearables/wff/setup | Resource-only package, separate bundle, manifest property, coordinate space, Android Studio deploy |
| S13 | https://developer.android.com/training/wearables/complications/exposing-data | Data source service, `UPDATE_PERIOD_SECONDS`, push-update guidance, time-dependent text, timelines |
| S14 | https://developer.android.com/training/wearables/wff/complication/default-provider-policy and https://developer.android.com/training/wearables/wff/complications | `DefaultProviderPolicy` with non-system providers; `ComplicationSlot` |
| S14b | https://developer.android.com/training/wearables/wff/complication/complication | Complication types and `[COMPLICATION.*]` fields |
| S15 | https://developer.android.com/training/wearables/notifications/bridger | Notification bridging, bridge tags, `BridgingConfig`, dismissal ids, what is not bridged |
| S16 | https://developer.android.com/training/wearables/data/network-access | Watch network access, Bluetooth proxy, FCM recommended for watches, Doze, duplicate-notification warning |
| S17 | https://docs.ntfy.sh/publish/ | ntfy publish headers, action types, 12 h default message cache, auth |
| S18 | https://developer.android.com/reference/androidx/wear/remote/interactions/RemoteActivityHelper | Open-on-phone API and intent constraints |
| S19 | https://9to5google.com/2026/06/16/wear-os-7-pixel-watch/ and https://engadget.com/2195052/wear-os-7-comes-to-pixel-watches (via search summary) | Wear OS 7 rollout to Pixel Watch 2/3/4 — **press-level** |
| S20 | https://android-developers.googleblog.com/2026/05/whats-new-wear-os-7.html | Wear OS 7: Tiles status, Wear Widgets, Live Updates, WFF v5 |
| S21 | https://store.google.com/gb/product/pixel_watch_3_specs and https://www.o2.co.uk/help/phones-sims-and-devices/google/pixel-watch-3-android-wear-os/specifications (via search summary) | Pixel Watch 3 display density and battery capacity |
| S22 | https://android-developers.googleblog.com/2025/05/whats-new-in-watch-faces.html (via search summary) and https://developer.android.com/training/wearables/wff/features | WFF v4/v5 feature lists; colour transforms with complication values |
| S23 | https://firebase.google.com/docs/cloud-messaging/android/message-priority | FCM normal vs high priority, Doze behaviour, deprioritization rule and 7-day window, `getPriority()` / `getOriginalPriority()` |
| S24 | https://firebase.google.com/docs/cloud-messaging/throttling-and-quotas (via search summary; an older URL returned 404) | FCM per-device and per-project limits, collapsible throttle |
| S25 | https://firebase.google.com/docs/cloud-messaging/send/v1-api | FCM HTTP v1 endpoint, service-account authorization, Admin SDK |
| S26 | https://firebase.google.com/pricing and https://firebase.google.com/docs/database/usage/limits | Spark plan limits for FCM, RTDB, Firestore; Functions not on Spark; RTDB connection and write limits |
| S27 | https://firebase.google.com/docs/database/rest/retrieve-data | RTDB REST `.json` access and Server-Sent Events streaming |
| S28 | https://docs.ntfy.sh/subscribe/api/ | ntfy JSON/SSE/WebSocket subscription, `poll=1`, `since=latest`, keepalive events |
| S29 | https://docs.ntfy.sh/subscribe/phone/ | ntfy Android app delivery (Firebase vs instant-delivery foreground service), broadcast intents, UnifiedPush distributor |
| S30 | https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-getprocessiocounters | Per-process I/O accounting and required access right |
| S31 | https://learn.microsoft.com/en-us/windows/win32/api/iphlpapi/nf-iphlpapi-getextendedtcptable | TCP table with owning PID per connection |
| S32 | https://docs.ntfy.sh/faq/ and https://docs.ntfy.sh/config/ (via search summary) | ntfy default visitor rate limits — **numbers for ntfy.sh's daily cap not confirmed** |
| S33 | https://learn.chatgpt.com/docs/config-file/config-advanced (redirect target of https://developers.openai.com/codex/config-advanced) | Codex `notify`: single JSON argument, `agent-turn-complete` only, payload fields |
| S34 | https://developer.android.com/training/wearables/data/data-items and https://developer.android.com/training/wearables/data/messages | DataItem 100 KB limit, persistence, offline reads, `setUrgent()`; `MessageClient` request/response, no persistence or retry |
| S35 | https://firebase.google.com/docs/database/rest/save-data | RTDB REST `PUT` / `PATCH`, multi-path updates |
| S36 | https://developer.android.com/training/wearables/always-on | Always-on apps on Wear OS 6+, ambient guidance |

Not found or not confirmed during research: the FCM data payload size limit on the pages fetched; RTDB access with a service-account OAuth token over raw REST (the Admin SDK is used instead); FCM latency to a wear app over the Bluetooth proxy; ntfy.sh daily message cap and message size limit; a ntfy or Tailscale client for Wear OS; the Pixel Watch 3 pixel resolution; whether `requestUpdate()` frequency is hard-throttled; official text for Codex `tui.notifications`; the transcript file formats of all three harnesses and the location of Codex rollout files (section 4.6, K15); any documented way to send a message to a running interactive `agy` or `codex` TUI from another process.
