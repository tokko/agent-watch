# Documentation index

Two kinds of documents live here:

- **How-tos and current state** describe the code as it is. Use these to set up and run agent-watch.
- **Design specs** were written before and during the first build (December 2026). They are kept for the reasoning behind the design, but parts of them describe things that were never built or were built differently (for example a Kotlin relay with `relay.toml`, a hook installer, a Tile, the phone as a Data Layer gateway). Where they disagree with [DECISIONS.md](DECISIONS.md), the decisions log wins; where they disagree with the code, [PROTOTYPE.md](PROTOTYPE.md) says which way the build went.

## How-tos and current state

| Document | What it covers |
|---|---|
| [../README.md](../README.md) | Overview, quick start, status and limits |
| [setup.md](setup.md) | Full setup from zero: Firebase project, `aw.local.json`, local emulator mode, building and installing the apps, setting the face, hook wiring per harness, running the relay, smoke test |
| [architecture.md](architecture.md) | Components, data flow, database paths, push messages, state machine and stall detection, reply ladder, battery strategy |
| [PROTOTYPE.md](PROTOTYPE.md) | Where the build differs from the specs, emulator setup |
| [../services/relay/README.md](../services/relay/README.md) | Relay details: endpoints, environment variables, harness adapter notes, what was verified with each harness, open items |
| [../CONTRIBUTING.md](../CONTRIBUTING.md) | Building and checks |

## Decisions

| Document | What it covers |
|---|---|
| [DECISIONS.md](DECISIONS.md) | The decisions log (D1 to D24). Authoritative over every spec below |

## Design specs (historic)

| Document | What it covers |
|---|---|
| [BRIEF.md](BRIEF.md) | The original product brief and requirements |
| [technical-spec.md](technical-spec.md) | Revision 3: topology, per-harness hook research, reply ladder, stall detection, data model and wire protocol, watch side, open on phone, risks and spikes |
| [visual-spec.md](visual-spec.md) | Version 0.2: the F3b stack face, palette, glyphs, ambient, watch screens (list, messages, reply) |
| [visual-spec-v0.1.md](visual-spec-v0.1.md) | Version 0.1 (ring and hero face). Superseded by v0.2, kept for reference |
| [plan.md](plan.md) | Build plan: spikes, milestones, the planned repo layout (differs from the actual one) |

## Design assets

| Path | What it is |
|---|---|
| [../design/mockups/](../design/mockups/) | Face and screen mockups (SVG and PNG). F3b and W1 to W4 are the adopted designs |
| [../design/diagrams/](../design/diagrams/) | Topology, session states, reply ladder and sequence diagrams (SVG) |
| [../design/REVIEW.html](../design/REVIEW.html) | Review page bundling specs and mockups from the design phase |
| [../apps/android/screens/](../apps/android/screens/) | Screenshots from the Wear OS 6 and phone emulators |
