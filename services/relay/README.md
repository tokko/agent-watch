# agent-watch relay (prototype P0)

Node 20+ (tested on 24.12), no npm dependencies. Reads `aw.local.json` at the repo root (`AW_CONFIG` overrides the path):
`{ secret, token, db, ns, port }`. `port` is the relay's localhost port (8787 here: the spec's 8765 is taken on this PC by another tool).

## Run

```powershell
# 1. RTDB emulator (0.0.0.0:9000, ns demo-agentwatch). Needs Java 21+ in JAVA_HOME, or AW_JAVA_HOME (e.g. <Android Studio>\jbr)
#    to override it; the script stops with an error if neither points at a JDK 21+.
powershell -ExecutionPolicy Bypass -File services\relay\scripts\start-emulator.ps1          # foreground
# 2. Relay (background, logs to services\relay\relay.log)
powershell -ExecutionPolicy Bypass -File services\relay\scripts\start-relay.ps1 -StallAfterS 120   # default 600
#    or foreground:  cd services\relay; $env:AW_STALL_AFTER_S=120; node relay.js
# 3. Simulated sessions
node services\relay\sim.js --scenario f3b         # static F3b mockup state (6 sessions, backdated)
node services\relay\sim.js                        # walk codex + antigravity through every state (add --with-claude)
node services\relay\sim.js --clear                # drop the f3b sessions
node services\relay\sim.js --approve <session-id> [--deny | --choice <label>]   # write a reply to inbox/ like the watch
# 4. Real Claude Code: run claude from tools\sandbox\ (project-scoped hooks in tools\sandbox\.claude\settings.local.json)
cd tools\sandbox; claude
# 5. Real Codex / Antigravity, from tools\sandbox (project-scoped hooks, see "Harness adapters")
cd tools\sandbox; node codex-aw.js              # or: node codex-aw.js exec -m gpt-5.6-luna "say hi"
cd tools\sandbox; agy                            # or: agy -p "say hi" --model gemini-4-hydrogen-low
```

Stop: kill the relay PID (it writes `alive_at: 0` on Ctrl+C / SIGTERM; a hard kill just leaves the last value). Stop the emulator with Ctrl+C or by killing its `java.exe` / `node.exe` tree.

Read the data: `curl "http://127.0.0.1:9000/aw/<secret>/snapshot.json?ns=demo-agentwatch"` (also `alive_at`, `detail/<id>`, `results`).

## Environment

| Var | Default | Meaning |
|---|---|---|
| `AW_STALL_AFTER_S` | 600 | D15 stall window |
| `AW_HOLD_S` | 120 | how long a `PermissionRequest` hook is held for a watch answer (also read by `hook.js`) |
| `AW_DONE_TTL_S` | 1800 | done/error -> idle |
| `AW_APPROVAL_SUSPECT_S` | 45 | antigravity suspected-approval heuristic |
| `AW_RESUME_MODEL` | (none) | `--model` for R3 `claude -p --resume` replies |
| `AW_CODEX_MODEL`, `AW_AGY_MODEL` | the session's own model (from the hook payload) | `--model` for R3 codex / agy resumes |
| `AW_CODEX_JS`, `AW_AGY_EXE` | found on `PATH` | `codex.js` of the npm install (spawned with node, no shell) / `agy.exe` |
| `AW_PORT` | `aw.local.json` port | relay port |
| `AW_RESUME_WAIT_S` | 120 | one resume per session at a time (reserved until the launched process exits); a reply queued behind a resume that has not reported within this fails (`resume_unconfirmed`) |

## Files

- `relay.js` - HTTP on 127.0.0.1 (bearer token): `POST /v1/hook/{claude|codex|antigravity}`, `GET /v1/sessions`, `PATCH /v1/sessions/{id}` (`snooze_minutes`, `never_stall`, `stall_after_s`, `ack`, `label`), `PUT|DELETE /v1/sim/sessions` (simulator only). Writes `snapshot`, `alive_at` (every 5 min), `detail/<id>`, `results/<id>`; streams `inbox` (SSE). Most work that touches a session's replies, asks or holds (inbox commands in arrival order, hook events, hold timeouts, resume start/exit, ticks, acknowledge/removal) runs as a step of that session's actor; each `results/<id>` has its own retrying writer that aims to never move a final status back, and persisted results are loaded at start so a replayed `reply_id` is not acted on again. Not yet inside the actor: PID attribution, simulator replace and shutdown, result pruning. See the root README's known issues for the remaining races.
- `hook.js <harness>` - hook shim. stdin -> relay -> stdout. Relay down: prints `{}`, exits 0 at once. Absolute deadline: 2 s, or `AW_HOLD_S` + 15 s for a holdable event (`PermissionRequest`, antigravity `run_command` `PreToolUse`).
- `adapters/` - `codex.js`, `antigravity.js`: payload -> normalised events, hold answer -> hook output, R3 resume command. Claude stays inline in `relay.js`.
- `lib/procs.ps1` - persistent PowerShell helper (Toolhelp32 + GetProcessTimes) for harness-PID attribution and P3 CPU sampling.
- `test/adapters.check.js` - reply-routing checks (concurrent asks, reply kind vs ask kind, `ask_id`, full-id sessions, resume reservation until exit, queued text re-checked against its ask, inbox retry after a failed RTDB call, no queued-over-terminal result, serialized result writes, queued texts as a FIFO, replay after restart, and a randomized interleaving check over `AW_CHECK_SEEDS` seeds (default 6) with injected RTDB failures, acknowledges and relay restarts). Temp files go to `AW_CHECK_TMP`, else the system temp dir, else `services/relay/.tmp`; with none writable it prints `skipped` against a second relay on its own RTDB secret with a stub codex; needs the emulator.
- `sim.js` - simulator. Walk sessions go through the real hook path with real payload shapes (codex and antigravity approvals are really held); f3b sessions are injected and never stall.

## Push (FCM, technical-spec 4.4)

- `lib/transport.js` turns each snapshot write into pushes to every token under RTDB `devices/<name>`: `alert` (high, TTL 1 h) when a session enters `needs_input` / `stalled` / `error` / `done` or gets a new ask; `state` (normal, collapse `aw_state`, TTL 10 min, coalesced 3 s) for other visible changes only (activity timestamps and `last_message` never push); `pull` when the snapshot would exceed the 4 KB data limit. No alerts for the first snapshot after a start. Dead tokens (`UNREGISTERED`) are deleted.
- `lib/transport-fcm.js`: FCM HTTP v1 sender; OAuth 2.0 JWT-bearer grant signed with `node:crypto`, access token cached until 1 min before expiry.
- Key: service-account JSON at `aw.local.json` `fcm_service_account`, default `%USERPROFILE%\.agentwatch\service-account.json`. Keep it outside the repo. Without it the relay logs `push: off (...)` once and runs push-less.
- Checks: `node services/relay/test/transport.check.js` (offline: JWT/OAuth request, signature, HTTP v1 body, 4.4 rules, against a local mock). `node tools/push-smoke.js` sends one test alert to every registered device (needs the key).

## What works (verified 2026-12-18)

- Real `claude -p` in `tools/sandbox/`: idle -> working -> done, `detail/` has the prompt and `last_assistant_message`.
- `PermissionRequest` held; `approve` written to RTDB `inbox/` -> hook returns `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}` -> tool ran. `deny` -> `behavior:"deny"` + `message`; Claude reported "Denied by the user from the watch." and wrote nothing. A hold that times out returns `{}` (normal permission flow; per the docs that is a denial in `-p` mode, the dialog interactively; the timeout path itself was not exercised with real Claude).
- Stall control: `sleep 170` tool with `stall_after_s=120` -> `stalled` at 126 s, back to `working` on the next hook.
- Text reply (R3): for an ended Claude session, `kind:"text"` runs `claude -p --resume <id> "<text>"`; the same session continues and its new messages appear.
- D15: harness PID found by walking up from the shim's PID to `claude.exe`; killed harness -> `error` (`process_exited`) ~30 s later; a CPU-busy tool (P3) stays `working` past `stall_after_s`.

## Harness adapters: codex, antigravity (verified 2026-12-18, codex-cli 0.177.3, agy 1.6.0)

Checked against the installed tools and their docs, not the spec's [U] rows. Wiring lives only in `tools/sandbox/`; nothing under `%USERPROFILE%\.codex`, `%USERPROFILE%\.gemini` or `%USERPROFILE%\.claude` is written.

| | Codex | Antigravity (`agy`) |
|---|---|---|
| Wiring | `tools/sandbox/.codex/hooks.json` (12 events -> `node "$AW_RELAY_DIR/hook.js" codex`; Codex runs hooks under `powershell.exe` in the session cwd, so the path comes from `AW_RELAY_DIR`, set by the wrapper and by relay resumes). Codex loads project hooks only for a **trusted project with trusted hooks**; without that they are silently skipped. `tools/sandbox/codex-aw.js` grants both for one invocation (codex.js resolved from absolute `PATH` entries only, args passed as an array): `-c projects.<repo>.trust_level="trusted"` + `--dangerously-bypass-hook-trust` | `tools/sandbox/.agents/hooks.json` (workspace hooks; 6 events -> `node ../../../services/relay/hook.js antigravity`: agy runs them under `cmd.exe` in the `.agents` directory). The CLI loads them without a trust step |
| Session id | `session_id` (UUIDv7: time-ordered, so the relay id is `codex:<full id>`; every harness is keyed by its full native id) | `rootConversationId` / `conversationId` |
| Messages | prompt from `UserPromptSubmit.prompt`, reply from `Stop.last_assistant_message` | prompt from `lastUserInput` when it changes; reply text is in no hook: read from `transcriptPath` (JSONL steps, newest `type:"PLANNER_RESPONSE"` `content` after the last `USER_INPUT`), present when `Stop` fires (K15 passed for agy) |
| Approvals | `PermissionRequest` (fires only when Codex would ask, e.g. `approval_policy="on-request"`) held while away; only `approve` (with the matching `ask_id`) -> `decision.behavior:"allow"`; anything else -> `"deny"`. `codex exec` rejects any request no hook answers | No approval event, but a `PreToolUse` hook may answer `auto_approve` / `deny` (held 45 s with `timeout: 120` and honoured). The relay holds `run_command` PreToolUse while away -> `auto_approve` / `deny`; hold released -> normal policy (TUI dialog, or soft-deny in `-p`). It fires for **every** `run_command`, including ones the policy would allow |
| Text reply (R3) | `codex exec resume -m <session model> -- <id> <text>` (+ the per-run trust flags for sandbox sessions); without `-m` resume switches to the config default model | `agy --conversation <id> --model <session model> -p <text>` (no `SessionStart` on resume: the relay treats any hook of an ended session as a resume) |
| Ended / liveness | `SessionEnd`; harness PID = `codex.exe` (shim <- powershell <- codex.exe) | no `SessionEnd`: ended when the sampler sees `agy.exe` (shim <- cmd <- agy.exe) gone after the turn; gone mid-turn -> `error`, `last_error` adds the transcript's last failed step if any |

Verified with real runs from `tools/sandbox` (cheapest models), looking at RTDB `snapshot` and `detail/<id>`:
- Codex `exec` via the wrapper: idle -> working -> done, `detail.messages` = prompt + reply; liveness `tree`.
- Codex approval: `PermissionRequest` held (`reply_caps` approve/deny) -> `approve` from `inbox/` -> `mkdir` ran -> done; messages include `(approved from the watch)`. `deny` -> not run, Codex replied that the escalation was denied.
- Codex text reply: `kind:"text"` on the ended session -> `delivered via resume` -> done -> working -> done, both turns in `detail.messages`.
- Codex killed (`codex.exe` force-killed mid-tool) -> `error`, `process_exited`, ~44 s later.
- agy `-p`: idle -> working -> done with the reply text from the transcript; `text` reply via `--conversation` resume -> new turn and messages; `run_command` held -> `approve` -> command ran; on a resumed turn `deny` -> not run, agy reported "denied by the pre-tool hook"; agy killed during a held approval -> `error` (`process_exited`).
- Not verified: the Codex and agy **interactive TUIs** (only `exec` / `-p` were run), Codex `Interrupt`, agy `Stop.error`, `fullyIdle:false` (mapped to `bg`), subagents, the Codex desktop app and agy App/IDE.

## Not done / limits

- No presence detection: holds are always on (`snapshot.presence = "away"`) until the watch sends `control away=false`. At the desk this delays Claude's own dialog by up to `AW_HOLD_S`.
- No `Stop` hold (R2), no Claude Channels: text to a *live* session is `queued` and delivered via resume once the process exits, else `expired` after 10 min. Same for codex and antigravity (R3 only).
- `AskUserQuestion` choice answers use `updatedInput.answers` (spec, unverified against real Claude; tested only with the fake session).
- P4-P7, loopback peers, blind 1800 s default, dashboard, restart recovery: not built. FCM: built, end-to-end delivery unverified until the service-account key exists; no `result` pushes and no shutdown push yet (devices poll `results/` while the reply screen is open; NO LINK from `alive_at: 0` comes with the next verify pull).
- Process attribution needs the native `claude.exe` (not an npm `node` install); otherwise liveness is `blind` (P1+P2 only).
- Antigravity at the desk: with no presence detection every `run_command` in a sandbox agy session waits up to `AW_HOLD_S` for the watch (send `control away=false` to stop gating). Codex sessions started with plain `codex` (not `codex-aw.js`) report nothing.

## Needs your OK

Codex project hooks only run without `codex-aw.js` (plain `codex`, the TUI, the desktop app) if the project and the hooks are trusted, which Codex stores **globally**, and `AW_RELAY_DIR` is set (user environment) to `<repo>\services\relay`. Not done; proposed change, made by Codex itself when you run it:
1. `cd <repo>\tools\sandbox; codex exec --trust "ok"` -> expected to add to `%USERPROFILE%\.codex\config.toml` (same form as the existing project entries there):
   ```toml
   [projects.'<repo, lower-case>']
   trust_level = "trusted"
   ```
   (this also enables any project config and MCP servers in this repo for future chats).
2. In the Codex TUI from `tools\sandbox`: `/hooks` -> trust the 12 agent-watch hooks (trust is stored against each hook's hash in Codex's user state; re-trust after editing `.codex/hooks.json`).

Antigravity needs nothing global.
