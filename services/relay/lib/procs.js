'use strict';
// Windows process snapshots for D15 liveness (P3) and harness-PID attribution.
// One persistent PowerShell helper (procs.ps1: Toolhelp32 + GetProcessTimes) answers
// each request with "pid|ppid|exe|cpu100ns" lines. Win32_Process via CIM took ~10 s here.
const { spawn } = require('child_process');
const path = require('path');

const SCRIPT = path.join(__dirname, 'procs.ps1');

let child = null;
let buf = '';
let waiting = [];

function ensure() {
  if (child) return;
  if (process.platform !== 'win32') return;
  child = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('<<END>>')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 7);
      const w = waiting.shift();
      if (w) w.resolve(parse(block));
    }
  });
  child.on('exit', () => {
    child = null;
    buf = '';
    const ws = waiting;
    waiting = [];
    ws.forEach((w) => w.resolve(null));
  });
}

function parse(block) {
  const map = new Map();
  for (const line of block.split(/\r?\n/)) {
    const p = line.trim().split('|');
    if (p.length !== 4) continue;
    const pid = Number(p[0]);
    if (!pid) continue;
    map.set(pid, { pid, ppid: Number(p[1]), name: p[2], cpu: Number(p[3]) / 1e7 });
  }
  return map;
}

// Resolves to Map<pid, {pid, ppid, name, cpu(seconds)}> or null if unavailable.
function snapshot(timeoutMs = 5000) {
  ensure();
  if (!child) return Promise.resolve(null);
  return new Promise((resolve) => {
    const w = { resolve };
    const t = setTimeout(() => {
      const i = waiting.indexOf(w);
      if (i >= 0) waiting.splice(i, 1);
      resolve(null);
    }, timeoutMs);
    w.resolve = (v) => { clearTimeout(t); resolve(v); };
    waiting.push(w);
    child.stdin.write('x\n');
  });
}

const HARNESS_EXE = {
  claude: /^claude(\.exe)?$/i,
  codex: /^codex(\.exe)?$/i,
  antigravity: /^(agy|antigravity)(\.exe)?$/i,
};

// Walk parents from `pid` until a process whose name matches the harness.
function findHarness(procs, pid, harness) {
  const re = HARNESS_EXE[harness];
  if (!procs || !re) return null;
  let cur = procs.get(pid);
  for (let i = 0; cur && i < 12; i++) {
    if (re.test(cur.name)) return cur.pid;
    if (cur.ppid === cur.pid) break;
    cur = procs.get(cur.ppid);
  }
  return null;
}

// All descendants of `root` (excluding root itself).
function descendants(procs, root) {
  const kids = new Map();
  for (const p of procs.values()) {
    if (!kids.has(p.ppid)) kids.set(p.ppid, []);
    kids.get(p.ppid).push(p);
  }
  const out = [];
  const stack = [root];
  const seen = new Set([root]);
  while (stack.length) {
    const id = stack.pop();
    for (const c of kids.get(id) || []) {
      if (seen.has(c.pid)) continue;
      seen.add(c.pid);
      out.push(c);
      stack.push(c.pid);
    }
  }
  return out;
}

function stop() {
  if (child) child.kill();
}

module.exports = { snapshot, findHarness, descendants, stop };
