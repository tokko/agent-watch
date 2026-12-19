# Contributing

agent-watch is a personal prototype. If you send a change, keep it focused and describe how you checked it. Read [docs/architecture.md](docs/architecture.md) first, and [docs/DECISIONS.md](docs/DECISIONS.md) before changing behaviour that a decision covers.

## Relay (Node 20+)

No dependencies and no build step.

```powershell
node services/relay/test/transport.check.js     # offline check of the FCM transport (JWT, HTTP v1 body, push rules) against a local mock
```

Run every script in `services/relay/test/` before sending a change to the relay. For behaviour changes, run the relay against the database emulator and drive it with the simulator (`node services/relay/sim.js`, see [docs/setup.md](docs/setup.md#smoke-test)).

## Android apps

```powershell
cd apps/android
.\gradlew.bat :wear:assembleDebug :face:assembleDebug :phone:assembleDebug
```

There are no Android unit tests yet; a clean build plus a check on the emulator is the bar. For UI changes, include an emulator screenshot (`adb -s <serial> exec-out screencap -p > screen.png`). The face is resource-only: keep `:face` free of code (`android:hasCode="false"`).

Gradle uses the JDK in `JAVA_HOME` (17+). Machine-specific JDK pins go in your per-user `~/.gradle/gradle.properties` (`org.gradle.java.home=...`), never in the committed `apps/android/gradle.properties`.

## Rules

- Never commit `aw.local.json`, `google-services.json`, service-account keys, database secrets or tokens. `.gitignore` covers the usual names; check `git status` anyway.
- Hooks stay project-scoped. Do not add code that writes to the global Claude, Codex or Antigravity configuration.
- Use the state names `working`, `needs_input`, `done`, `stalled`, `error`, `idle` and the harness ids `claude`, `codex`, `antigravity` exactly.
