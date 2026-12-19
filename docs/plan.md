# Agent Watch: build plan

Version 0.2, 2026-12-18. Inputs, in precedence order: `DECISIONS.md` (D1-D19) > `technical-spec.md` revision 2 (tech) / `visual-spec.md` (vis) > `BRIEF.md`.
Spike ids: K1-K14 (tech section 8), V1-V5 (vis probes), S0 (device precondition, now resolved by D16). Sizes: S = up to 1 day, M = 2 to 4 days, L = 1 to 2 weeks.

## 0. Ground rules for this build

1. One harness end-to-end first: `claude` (richest hooks, native HTTP hook, no `curl.exe` piping). `codex` and `antigravity` join only after Claude works from hook to wrist (M4).
2. The 45 mm face is fixed (D16). F1 has been drawn and **F1b with the count-before-glyph fix and wider inter-pair gaps (D17)** is the approved hero. M1 is now the remaining 19 frames at 45 mm, each accepted on the wrist.
3. Visual acceptance is the human looking at the real watch at arm's length and at 35 cm. Screenshots are records, not acceptance.
4. Spike code lives in `spikes/`, is throwaway, and is deleted when its milestone lands. Each spike outcome is appended as a row to `DECISIONS.md`.
5. When the human accepts a face frame, a transport change, or a deploy loop, the method is recorded in `docs/RECIPE.md`.
6. Parked, not v1 (start only on a yes): Claude Channel shim (K4, tech Q5), Codex App Server (K6), watch-local notifications with distinct haptics (D8 v1.1, vis decision 9), Wear Widgets, cloud sessions, watch-direct FCM (K12; adopt only if it passes and meets the battery budget).
7. Transport is **Firebase primary, ntfy fallback** (D14, D19). No always-on Tailscale, no inbound ports, no socket held by our apps on the primary path.

## 1. Feasibility spikes (ordered by how much of the design they can invalidate)

| # | Question | Cheapest decisive test | Pass | Fail: what changes in the plan | Before |
|---|---|---|---|---|---|
| K13 | Does the D15 process-tree liveness model actually separate a running tool from a hung one? Harness PID attribution through the TCP owner table, loopback-peer discovery (Gradle daemon, adb server), I/O counters as network-read proxy, exclusion of the harness's own CPU | Console tool that, given a harness PID, logs signals P3-P6 every 15 s (tech 3.3). Run against (a) a real 20-min Gradle build per harness, (b) `ping -t` idle-wait, (c) a `curl` to a blackholed address, (d) a long model response with no tools, (e) one task inside WSL | (a) and (d) stay `working` for 20 min; (c) becomes `stalled` by 10 min; attribution works for all three harnesses | **D15 stall model collapses to `blind` + `watch_paths`.** `stall_after_s` jumps to 30 min in tool phase; per-session `never_stall` becomes the normal escape; the whole section-3 state machine shrinks. Rework before M0 ships | M0 |
| K1 | Can a WFF face draw our agent layer from our own data source, fixed slot, no user setup? (D3, vis 8) | Stub `:face` with one `RANGED_VALUE` source and one `SMALL_IMAGE` source; minimal face with two non-customizable slots defaulting via `DefaultProviderPolicy`. Value flipped by `adb shell am broadcast`. Check: (a) arc style chosen by floor/modulo decode; (b) image slot renders crisp at hero size; (c) slots bind with no picker; (d) timeline expiry flips to "no link" on its own; (e) clock-minus-complication arithmetic for age | (a)-(d) pass: L0 route (WFF-drawn ring + hero) | (a) fails: L1 (seven slots, direct codes). (a)+(b) fail: L2 (companion-rendered images). (c) fails: one-time manual slot setup in first-run checklist. (d) fails: companion pushes hero code 7 on link loss. (e) fails: age via time-dependent text, or dropped from face | M2 |
| K7 | Is FCM reliable from an outbound-only PC relay to an idle, unplugged phone? High-priority wake in Doze, normal-priority deferral, deprioritization risk | Relay stub sends one high-priority alert every 10 min for 3 h to a phone left idle and unplugged; log send time, receive time, `getPriority()` vs `getOriginalPriority()`. Repeat normal priority to measure the Doze deferral section 1.3 must tolerate | All high-priority alerts within 30 s; normal-priority deferral bounded (<= 20 min) and consistent | **Transport switches to ntfy** (K14 becomes primary). Falling back on both is a blocker for M0 sign-off; may need to widen NO LINK windows or require phone-app foreground service on the primary path | M0 sign-off |
| K12 | Does FCM direct-to-watch work on PW3? Latency in ambient and over the Bluetooth proxy; battery cost | Stub wear app with `FirebaseMessagingService`; 30 high-priority and 30 normal messages over 3 h, watch worn, phone connected, then phone away on Wi-Fi/LTE. Log latency; `batterystats` for the period | Latency comparable to the phone path; battery cost <= 5 %/day | **Stay on the v1 phone gateway (T9 baseline).** Nothing else changes in the plan; `:wear` loses its own `FirebaseMessagingService` and the K12 verify-pull worker | M5 (K12 is the topology upgrade, not a blocker) |
| K2 | Does hook-hold work without wrecking the local UI, and is the returned text acted on? (tech Q3) | 20-line Python HTTP server that sleeps 60 s then returns the decision JSON. Claude first: one approval, one turn end. Observe local UI during the wait, whether typing or Esc releases it, whether `reason` is obeyed. Repeat for `codex` and `antigravity` before M4 (Antigravity also: is `timeout: 600` honoured, K5) | Approve/deny via held `PermissionRequest` and text via held `Stop` both work for Claude | Approvals degrade to notify + open-on-phone; free text degrades to `resume` after exit + open-on-phone. M3 shrinks to notify + open; reply tiers R1/R2 dropped for that harness | M3 (claude), M4 (others) |
| K3 | Do bridged phone notifications reach the watch with Approve/Deny and a `RemoteInput` that offers voice and keyboard, fast enough? Does `RemoteActivityHelper` deliver `agentwatch://` links? | Phone stub posts one notification with Approve, Deny, Reply (`RemoteInput` + choices). 10 trials: latency, picker options on the watch, reply text arrives at the phone receiver. From a stub wear activity, open `agentwatch://s/x` and an https link | Both inputs offered, reply arrives, median latency under 5 s, custom scheme delivered | Notifications move to the wear app (`BridgingConfig` excludes ours). M2/M3 notification work moves from `:phone` to `:wear`; distinct haptics (D8) come for free. If custom scheme fails, phone app claims an `https` app-link on a domain we own | M2 |
| K14 | Is a custom ntfy client viable as the primary when K7 fails? Stock-ntfy-app broadcast receiver, foreground-service stream, ntfy.sh limits | Subscribe the ntfy app to a test topic; register the receiver in a stub phone app; publish every 10 min for 2 h with the phone idle; count and time deliveries; note any HTTP 429. Then test an in-app `wss://` foreground stream | Broadcast-receiver option delivers reliably, OR the foreground stream survives 2 h idle without drops | Firebase stays the only viable transport. If K7 **also** failed, M0 ships without a push path and re-scopes to local dashboard only, blocked on human unblocking the design | M0 if K7 failed; else M5 (upgrade) |
| K1b | Is push-to-pixels latency acceptable? (vis U8, U15) | Same K1 stub: 20 flips screen-on, 20 in ambient; stopwatch from broadcast to pixels | Interactive median under 5 s; ambient visible by next wake | Face becomes a slow board; notifications carry all urgency (already the design); Tile becomes the fast overview | M2 |
| K10 | Will stall alerts be signal, not noise? | Passive: during M0, relay logs would-be stall transitions for 3 working days with the liveness trace on; human labels each true/false (5 min a day) | 80% or more true | Raise defaults, add per-tool and per-project thresholds before M2 ships stall notifications | M2 |
| K11 | Do `cmd.exe` + `curl.exe --data-binary @-` hooks deliver payloads intact on Windows? | Codex and Antigravity hook to the relay's raw-log endpoint with a prompt containing quotes, `&`, `%`, and non-ASCII; compare logged JSON | Byte-identical JSON | Ship one tiny stdin forwarder (`aw-hook`) built from `:relay`; hook snippets call it instead of `curl` | M4 |
| K5 | Is there any reliable Antigravity `needs_input` signal? | Log every Antigravity hook payload through one session that hits an approval prompt; look for a waiting marker | A field or transcript line marks "waiting" | Antigravity `needs_input` stays "suspected approval" (45 s heuristic) only | M4 |
| V1 | Do native steps, heart rate, battery and date tags render on PW3? | Static F1 face in M1 shows all four | Values correct vs the stock face | Use spare slots bound to system providers (vis 8.2 fallback) | M1 |
| K8 | Can vendor deep links be built automatically? | Remote Control on in Claude and Antigravity; dump hook env/headers; compare with the URL each shows | Claude bridge id and Antigravity conversation link reproducible | Open-on-phone always targets the phone-app session screen (D18 fallback) | M3 |
| V2 | Does WFF select JetBrains Mono NL static weights correctly? | M1 frames use Light, Regular, Medium, Bold; compare on wrist | Four distinct weights | Bundle each weight as its own font file; worst case device font | M1 |
| V3 | Can WFF drive motion M2 (pulse) and M3 (bead) from the seconds source? | One berth with M3 and the hero with M2 on an M1 frame | Smooth enough by eye | Drop motion; static design stands (vis 7) | M6 |
| V4 | Ambient: lit budget and burn-in shift (vis U5, U17) | `screencap` in ambient on F5 and F11; measure lit area; watch an hour for system shift | Lit area 12% or less; system shift observed | Thin rails further; implement 4-step self-shift (vis 4 rule 5) | M6 |
| V5 | Custom vibration patterns honoured on PW3? | Only if K3 fails or D8 flips: wear stub plays the four patterns | Rhythms distinguishable blind | Accept default buzz | v1.1 |
| K9 | Battery within 3% per day (v1) / 5% per day (K12)? | `dumpsys batterystats` A/B over two working days | within budget | Lower verify-pull cadence, drop non-urgent refreshes | M7 |
| K4, K6 | Claude Channel shim / Codex App Server | Per tech section 8 | | Parked | post-v1 |

**Run order in practice.** K13 runs FIRST, before M0 is coded, because D15 is the whole stall model (console tool, no apps, half a day). K1 and K7 run in parallel during M0 (K1 needs the face stub; K7 needs the relay stub but nothing on the phone beyond installing the stock ntfy app if K14 is also on deck). K10 runs passively through M0. K3 + K2-claude in parallel with M1. K11 + K5 before M4. K12 before deciding topology (M5 timebox). K9 at M7.

## 2. Milestones

| M | Goal | Scope in | Scope out | Deliverables | Acceptance test (human, under 5 min) | Size |
|---|---|---|---|---|---|---|
| M0 | Claude alerts reach the phone through Firebase with **zero Android app of ours**. Stall detection on by log only | Relay: hook ingest (`/v1/hook/claude`), Claude normaliser, session store + `state.json`, D15 state machine, process-tree liveness (tech 3.2-3.3, gated on K13), raw payload log, local dashboard (`127.0.0.1:8765/`), FCM publisher using the service-account key (D19), RTDB `snapshot` + `alive_at` writes, ntfy fallback publisher. Would-be stall log for K10. `install-hooks.ps1` for Claude only, diff first, `-Uninstall`. Firebase project created, `relay.toml` sample, service-account key path documented. **M0 receiver = stock ntfy.sh Android app subscribed to the fallback `down` topic; Firebase deliveries verified from the Firebase console's "Compose notification" + the FCM REST echo endpoint.** No `:phone`, no `:wear`, no `:face` yet | Codex, Antigravity, replies, hook-hold, presence, phone/watch apps, autostart, open-on-phone | `:protocol`, `:relay`, `hooks/` (Claude snippet + installer), `relay.toml` sample, Firebase project id + database URL in `docs/RECIPE.md` | Relay running, test config `stall_after_s` 60 s. 1) In Claude CLI ask it to run a shell command needing approval: stock ntfy app on the phone buzzes "Claude needs input" within 10 s; dashboard shows `needs_input`. 2) Approve at desk: dashboard goes `working` then `done`; "done" notification arrives. 3) New prompt, kill the `claude` process mid-turn: within 90 s the stall signal appears in the log (K10 labelling) AND, if `stall_after_s` were enforced, the ntfy "stalled" alert fires | M |
| M1 | Draw and approve the remaining 19 mockup frames at 45 mm | Mockup frames F2-F12, T1-T2, L1, D1-D2, R1-R2, N1 at 45 mm using fixtures from vis section 9 and the **F1b (D17) hero conventions** (count-before-glyph, wide inter-pair gaps). V1, V2 probed on the static face stub that already carries F1b | Any live data, 41 mm layouts (D16 removed the size question), motion beyond a V3 probe, other frame sizes | Per-frame PNGs at 456 x 456, static `:face` showing one frame at a time, `docs/RECIPE.md` entry logging the F1b acceptance method for reuse | Install the static face stub, flip through the 19 frames via `adb shell am broadcast`. For each frame: at arm's length, name the top state in under 1 s; at 35 cm, read the hero line and the meta line. Human says accept or lists changes. F11 ambient: lit area 12% or less (screencap + `tools/measure-ambient.py`). F12 greyscale: every state identifiable | M |
| M2 | Claude end-to-end, read-only, on the wrist | `:phone`: `FirebaseMessagingService`, settings (database URL + secret, scanned from a QR shown by the local dashboard), notification builder (tech 5.6, no reply actions yet; tap = session screen), Data Layer `/aw/state` writer, verify-pull `WorkManager` (tech 1.3). `:wear`: `WearableListenerService`, snapshot store, encoder (berth codes, hero code, count, monogram, overflow, since/expiry per vis 8.1, order per D1), HERO and RING sources (K1 L0 route), timeline expiry. Live `:face` bound to live slots. Debug-only `POST /v1/debug/snapshot` on the relay | Replies, Tile, list/detail screens, other harnesses | `:phone`, `:wear`, `:face` APKs (same debug key), `tools/deploy.ps1` | 1) Claude approval request: watch buzzes within 15 s and face hero shows diamond, 1, NEEDS INPUT, "CL · now" (F1b convention). 2) Approve at desk: face goes WORKING or DONE within 1 min. 3) Debug expiry 2 min, stop the relay: within 27 min (tech 1.3 worst case) face shows NO LINK with "last Nm". 4) Restart relay: face recovers within one verify-pull | L |
| M3 | Reply from the wrist to Claude | Presence (`GetLastInputInfo`, lock state), hook-hold per tech 2.4, reply router R1-R4, `reply_result`, idempotent `reply_id` written to `inbox/<reply_id>`, `PATCH` snooze. Notification actions Approve, Deny, Reply (`RemoteInput` voice and keyboard), Snooze on stalled. Open-on-phone: **D18 order** = vendor deep link if K8 passed (`claude.ai/code/<id>`), else phone-app session screen `agentwatch://s/<id>` (tech 6.1) | Mid-turn text (Channel, parked), Codex/Antigravity replies, watch reply screens | Relay reply path, phone `RemoteInput` reply receiver + `PUT inbox/.json` writer, Claude hook snippet updated with hold timeouts, phone-app session screen (`SessionActivity`) | 1) Start a Claude task that will ask approval, lock the PC (Win+L). Watch notification: tap Approve; session proceeds. 2) At `done`, Reply by voice "also list the files": Claude continues. 3) Unlock PC during a new hold: hold releases, local dialog shows normally. 4) "Open on phone" on a notification opens either the Claude app (K8 pass) or the phone-app session screen | M |
| M4 | All three harnesses | Codex and Antigravity hooks + normalisers (tech 2.2), installer extended (Codex `/hooks` trust reminder), Antigravity suspected-approval heuristic (tech 3.5), hook-hold renderers for both, `resume` commands, capability matrix exposed in `reply_caps`. Forwarder `aw-hook.exe` only if K11 fails | Codex App Server, Antigravity approvals by reply | Adapter code in `:relay`, hook snippets for both, updated installer | Per harness (about 2 min each): trigger a turn end with PC locked: watch shows DONE with CX / AG; reply by keyboard; agent continues. Codex: an approval request shows NEEDS INPUT and Approve works. Antigravity: a gated tool waiting 45 s shows "May need approval" | M |
| M5 | Watch companion screens + K12 decision | Tile (D7: attention strip, two rows, "All N"), session list (header, no-link banner, Away footer if Q3 = yes), detail (vis 6.3), reply screen (vis 6.4, 3 s undo, quick texts, voice, keyboard, choices), open-on-phone via `RemoteActivityHelper`, MessageClient `/aw/cmd` + `/aw/result`. **K12 spike run here**: if it passes AND battery <= 5%/day, `:wear` gains its own `FirebaseMessagingService` and the phone app shrinks to the session screen only (`notifier: "watch"`) | Wear Widgets, swipe actions, filters | `:wear` UI, Tile preview image, K12 outcome in `DECISIONS.md` | With the debug snapshot of F3 data: Tile shows strip 2, 1, 0 and rows api-refactor, billing-webhooks, "All 12". Tap a row: detail. From a real held Claude `Stop`: Reply, keyboard, Send, countdown, "Delivered". Away toggle writes a `control` command to `inbox/` (dashboard flips presence) | M |
| M6 | Face complete | Frames F2 to F12 driven by live fixtures via debug snapshot, overflow and echo arc, two no-link loudness levels, motion M1 to M3 (V3), ambient budget and burn-in (V4), motion user setting | New visual language, colour themes, 41 mm | Updated `:face`, per-frame on-device screenshots, RECIPE update | Human walks the fixture list (about 20 s per frame): each frame matches its "Must show" row in vis 9; F12 readable in greyscale on device | M |
| M7 | Daily-use hardening | Logon task autostart (`schtasks /SC ONLOGON /RL LIMITED`, tech 7.4), rolling logs, stall flapping guard + repeat rule (tech 3.7), K10 thresholds applied, K7 result applied to FCM priority usage, K9 measurement, installer `-Uninstall` verified, ntfy fallback round-tripped once | New features | Autostart script, tuned `relay.toml` defaults, batterystats report | Reboot PC, log in, touch nothing else: a Claude approval request reaches the watch. Read batterystats: within budget. Run `install-hooks.ps1 -Uninstall`: diff shows only our entries removed. Flip `transport = "ntfy"` in `relay.toml`, restart, repeat test 1: alert still arrives | S to M |

### 2.1 Does M0 need any Android code?

**No.** The M0 receiver is the **stock ntfy.sh Android app** subscribed to the fallback `down` topic. Firebase delivery is verified from the Firebase console ("Compose notification" to the project's test devices, and the FCM REST echo endpoint logged by the relay) and from RTDB rule checks in the simulator. This is the cheapest early value: it proves Claude hook → relay → stall detection → push to phone, with no APK to build, install, pair-debug or sign. The Firebase console cannot act as a receiver for replies or snapshots; the Android apps arrive in M2.

Side effect: if K7 fails and K14 then also fails, M0 has no viable receiver path and the plan pauses before coding further on Firebase.

## 3. Milestone dependencies

1. K13 → M0 (D15 stall model must hold before the relay ships it).
2. M0 → M2, M4; K7 and K10 run during M0; K14 only runs if K7 fails.
3. K1 (+ K1b) → M2 (rendering route L0/L1/L2/L3).
4. M1 → M2 (frames approved before they go live), M6.
5. K3 → M2 (notifications), M3.
6. K10 → M2 sign-off (stall notifications on by default).
7. M2 + K2 (claude) + tech Q3 → M3.
8. M3 + K2 (codex, antigravity) + K11 + K5 → M4.
9. M2 + M3 → M5; K12 runs inside M5.
10. M2 + M1 + V3 + V4 → M6.
11. M4 + M5 + M6 → M7 (battery measured on the full set); K9 at M7.
12. M1 and M0 are independent and can run in parallel; so can M5 and M6.

## 4. Repo and module layout

Single repo (monorepo), one Gradle build (assuming tech Q1 = Kotlin).

| Path | Module | What | Notes |
|---|---|---|---|
| `protocol/` | `:protocol` | Session object, states, urgency order (D1), frames, reply command, normalised events; kotlinx.serialization | Pure Kotlin/JVM; used by relay and apps |
| `cloud/` | `:cloud` | Tiny HTTPS client for RTDB paths (snapshot GET, `alive_at` GET, device PUT, command PUT) and the snapshot/`rev` store | Shared by `:phone` and `:wear` so K12 is wiring, not a rewrite |
| `relay/` | `:relay` | Ktor server: hook ingest + normalisers, D15 state machine, stall + process-tree sampler, presence, hook-hold, reply router, local dashboard, Firebase Admin SDK (FCM send + RTDB streaming listener on `inbox/`), ntfy fallback | `gradlew :relay:run` in dev; `installDist` for the logon task |
| `phone/` | `:phone` | `FirebaseMessagingService`, notification builder + reply receiver, Data Layer writer, verify-pull `WorkManager`, session screen (`agentwatch://s/<id>`) | Same applicationId and debug key as `:wear` |
| `wear/` | `:wear` | Data Layer listener, snapshot store, encoder, complication sources, Tile, list/detail/reply screens. K12 variant: own `FirebaseMessagingService` + verify-pull worker behind a build flag | |
| `face/` | `:face` | WFF v4 resources only (`hasCode=false`): `watchface.xml`, glyph PNGs, JetBrains Mono, preview | Separate package `dev.agentwatch.face` |
| `hooks/` | none | `install-hooks.ps1` (diff first, idempotent, `-Uninstall`), one snippet per harness | Edits global agent configs only when the human runs it |
| `tools/` | none | `deploy.ps1` (build + install to given serials), `measure-ambient.py` | |
| `spikes/` | none | Throwaway spike code (K13 console tool, K1 face stub, K7 FCM stub, K14 ntfy stub) | Deleted as each milestone lands |
| `docs/` | none | Specs, `DECISIONS.md`, `plan.md`, `RECIPE.md` (created at first acceptance), `firebase-project.md` (project id, database URL, where the service-account key lives) | |

## 5. Build and deploy loop on Windows

| Step | Loop |
|---|---|
| Firebase one-time | Create project (Spark), register `dev.agentwatch`, download `google-services.json` into `:phone` and `:wear`, create RTDB with rules from tech 1.1 item 6, generate service-account key to `%APPDATA%\agent-watch\service-account.json` (user-only ACL), note DB URL. ~20 min (tech 7.1) |
| Watch setup | Watch: Developer options on, ADB + Wireless debugging. `adb pair` then `adb connect`. Keep on charger during dev loops. Ports change on reconnect |
| Phone setup | USB or wireless `adb`. Install the stock ntfy app for the M0 receiver; from M2 on, install `:phone`, enter DB URL + secret via QR from the local dashboard, grant notification permission |
| Relay loop | `gradlew :relay:run`; hooks already point at `127.0.0.1:8765`; restart takes seconds; replay a recorded payload with `curl` against `/v1/hook/claude` |
| Face loop | `gradlew :face:assembleDebug`, install to the watch, select via long-press or the Android Studio watch-face run config. Validate `watchface.xml` with Google's WFF validator before install. Judge on the wrist; `adb exec-out screencap -p` only for the record |
| Phone + wear loop | `tools/deploy.ps1 -Phone <serial> -Watch <ip:port>` builds `:phone` and `:wear` with the shared debug key and installs both; open the wear app once so the data sources register. Drive states with `POST /v1/debug/snapshot` |
| Hooks loop | `install-hooks.ps1` shows the diff, writes on confirm; Codex needs `/hooks` trust after every change |

## 6. Open questions: what blocks what

"Default" is what the plan builds if unanswered. Answer the earliest-blocking ones first. Tech-spec questions are Q1-Q15 (tech section 10); vis questions use the vis numbering.

| Question (short) | Source | Blocks | Default |
|---|---|---|---|
| Relay in Kotlin/JVM or Node? | tech Q1 | M0 | Kotlin/JVM |
| **Firebase project + service-account key on PC?** | tech Q2 | **Answered by D19 (yes)** | — |
| Hook-hold while away acceptable? | tech Q3 | M3, M5 (Away toggle) | Yes, tech 2.4 defaults |
| May the installer edit your global hook configs (diff first)? | tech Q4 | M0, M4 | Prints snippets; you paste |
| Launch Claude with the dev-channel flag? | tech Q5 | post-v1 only (K4) | No |
| Using Claude / Antigravity Remote Control, left on? | tech Q6 | M3 (D18 vendor-link tier) | Assume no; fallback to phone-app session screen |
| **Which watch size, which Wear OS?** | tech Q7 | **Answered by D16 (45 mm, PW3 on Wear OS 7); confirm SDK with `adb`** | — |
| Should `done` buzz, or only needs_input/stalled/error? | tech Q8 | M0 (ntfy topic choice), M2 | All four; `done` at default importance |
| Codex desktop app in use, or CLI only? | tech Q9 | M4 | CLI only |
| **Session text passes through Google (RTDB) / ntfy.sh cache?** | tech Q10 | **Answered by D19 (acceptable)** | — |
| If K12 passes, adopt watch-direct topology? | tech Q11 | M5 topology decision | Adopt if K9 budget holds (5%/day) |
| Agents run work inside WSL or containers often? | tech Q12 | K13 tuning, stall thresholds | Rarely; `watch_paths` where needed |
| Stall window 10 minutes? | tech Q13 | M0 (`stall_after_s` default) | 600 s |
| NO LINK takes up to ~27 min to show? | tech Q14 | M2 verify-pull cadence | Fine |
| ntfy.sh public server, or self-host? | tech Q15 | M0 fallback topic (and M0 primary if K7 fails) | ntfy.sh |
| Urgency order: `needs_input` first or `stalled` first? | vis 1, D1 | M1, M2 | D1 holds: `needs_input` first |
| Left or right wrist (ring direction)? | vis 5 | **Answered by D16 (left; ring clockwise from 12)** | — |
| Health stat: steps or heart rate? | vis 4 | M1 | Steps; heart rate as a setting |
| Two fixed agent slots vs reassignable slots? | vis 10, D4 | M1 | Two fixed slots |
| Typeface: JetBrains Mono NL? | vis 7 | M1 | JetBrains Mono NL (confirmed on F1b) |
| Face rendering route L0 vs images? | vis 8, D3 | M2 | Decided by K1, not by you |
| Default buzz now, distinct haptics later? | vis 9, D8 | M2 | Default buzz (bridged) in v1 |
| No-link: face only, or also notify after N min? | vis 3 | M2 | Face, Tile, list only |
| **Hero convention: count before glyph with wider inter-pair gaps?** | plan-raised | **Answered by D17 (yes, F1b fixed)** | — |
| **Open-on-phone fallback target?** | plan-raised | **Answered by D18 (vendor deep link > companion app session screen; no Firebase-hosted web page)** | — |
| Reply safety: 3 s undo + explicit Send? | vis 2 | M3, M5 | Yes |
| Session titles off the face? | vis 6 | M5 | Titles in companion surfaces only |

Removed from v0.1: Tailscale vs LAN (D14), ntfy.sh public vs self-hosted as a *primary* (D14 made it fallback; Q15 still asks for the fallback host), always-on phone WebSocket (D14), watch size (D16), wrist direction (D16), Firebase-hosted web page as open-on-phone (D18).

## 7. Risks register (top 7)

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | D15 process-tree liveness does not separate running from hung (K13) | Medium | **Very high** (the whole stall model, hence the headline feature) | K13 first, before M0 is coded; fallback is `blind` mode with 30-min threshold + `watch_paths` + per-session `never_stall` |
| R2 | FCM is late or deprioritized to an idle phone (K7) | Medium | High (the real-time path) | K7 before M0 sign-off; ntfy custom client ready via K14; keep `high` priority only on visible alerts (tech 1.1 item 3) |
| R3 | WFF cannot decode the packed snapshot, bind our provider without setup, or expire stale data (K1) | Medium | High (hard req 1) | K1 before M2; fallback ladder L1, L2, L3 (vis 8.3); M1 F1b design survives route changes |
| R4 | Hook-hold misbehaves: blocks local UI, harness ignores the reply, timeout cuts short (K2) | Medium | High (reply path for all three) | Holds only while away; release on presence; K2 per harness before M3/M4; fallback to notify + open-on-phone + `resume` after exit |
| R5 | Bridged notifications drop the `RemoteInput` action or the custom-scheme deep link (K3) | Low to medium | High (hard req 3) | K3 before M2; switch to watch-local notifications (unlocks distinct haptics); https app-link if custom scheme fails |
| R6 | Stall alerts are noisy; headline feature becomes ignored (K10) | High | Medium | Log-only stall run during M0 with human labelling; phase-aware thresholds, flapping guard, snooze; stall notifications ship only after K10 |
| R7 | Harness hook surfaces shift or fail on Windows (Codex `/hooks` trust, Antigravity no approval event, `curl.exe` stdin, Antigravity timeout ceiling) | Medium | Medium | Adapters forward raw payloads, normalisation in one relay file per harness; raw payload log for fast diagnosis; K11/K5 before M4; Claude proven first so one harness always works |

(The revision-1 R4 "phone WebSocket dies in Doze" is gone: D14 removed the always-on phone socket.)
