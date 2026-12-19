#!/usr/bin/env node
'use strict';
// Codex with the agent-watch hooks from .codex/hooks.json, for this invocation only.
// Codex loads project hooks only for a trusted project with trusted hooks; both are granted here
// per run (-c projects.<repo>.trust_level + --dangerously-bypass-hook-trust). Nothing is written
// to ~/.codex. Usage, from tools/sandbox:  node codex-aw.js [codex args]   e.g. node codex-aw.js exec "say hi"
// codex.js is resolved from absolute PATH entries only (never the current directory) and started
// with node directly: arguments are passed as an array, no shell re-parses them.
const { spawn } = require('child_process');
const adapters = require('../../services/relay/adapters');

const codex = adapters.get('codex');
const js = codex.codexJs();
if (!js) { console.error('codex-aw: codex (npm @openai/codex) not found on PATH'); process.exit(1); }

const env = { ...process.env, AW_RELAY_DIR: adapters.RELAY_DIR }; // .codex/hooks.json runs "$AW_RELAY_DIR/hook.js"
const child = spawn(process.execPath, [js, ...codex.trustFlags(adapters.SANDBOX), ...process.argv.slice(2)], { stdio: 'inherit', env });
process.on('SIGINT', () => {}); // Ctrl+C belongs to codex
child.on('exit', (code, sig) => process.exit(code == null ? (sig ? 1 : 0) : code));
child.on('error', (e) => { console.error(`codex-aw: ${e.message}`); process.exit(1); });
