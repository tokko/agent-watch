'use strict';
// Harness adapters for the relay: raw hook payload -> normalised events (tech-spec 4.2),
// hold answers -> hook output, text replies -> headless resume (R3).
// Claude stays inline in relay.js; codex and antigravity live here.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = path.join(REPO, 'tools', 'sandbox');
const RELAY_DIR = path.join(REPO, 'services', 'relay'); // AW_RELAY_DIR for the codex hook commands

const inSandbox = (cwd) => !!cwd && (path.resolve(cwd) + path.sep).toLowerCase().startsWith((SANDBOX + path.sep).toLowerCase());

// First executable `name` found in an absolute PATH entry (never the current directory, so a
// local codex.cmd / agy.exe cannot shadow the real one). Spawned without a shell: replies are
// user text and must not be shell-parsed.
function onPath(name) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function summarizeInput(input) {
  if (!input || typeof input !== 'object') return '';
  return input.command || input.CommandLine || input.file_path || input.path || input.AbsolutePath || input.url || input.pattern || input.description || JSON.stringify(input);
}

// Detached headless run; its own hooks report the new turn to the relay.
// Resolves the ChildProcess only once it has actually spawned (missing cwd or binary -> false);
// the relay watches its exit to keep a second resume from starting alongside it.
function launch(s, file, args, log, env) {
  log(`${s.id} resume: ${path.basename(file)} ${args.slice(0, -1).join(' ')} <text>`);
  if (s.cwd && !fs.existsSync(s.cwd)) { log(`${s.id} resume failed: cwd ${s.cwd} does not exist`); return Promise.resolve(false); }
  return new Promise((resolve) => {
    try {
      const p = spawn(file, args, { cwd: s.cwd || undefined, env: env || process.env, stdio: 'ignore', windowsHide: true, detached: true });
      p.once('spawn', () => { p.unref(); resolve(p); });
      p.once('error', (e) => { log(`${s.id} resume failed: ${e.message}`); resolve(false); });
    } catch (e) {
      log(`${s.id} resume failed: ${e.message}`);
      resolve(false);
    }
  });
}

const adapters = new Map();
for (const name of ['codex', 'antigravity']) {
  const a = require(`./${name}`)({ REPO, SANDBOX, RELAY_DIR, inSandbox, onPath, summarizeInput, launch });
  adapters.set(name, a);
}

module.exports = { get: (h) => adapters.get(h) || null, launch, onPath, REPO, SANDBOX, RELAY_DIR };
