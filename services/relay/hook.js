#!/usr/bin/env node
'use strict';
// Hook shim: node hook.js <harness>
// Reads the hook JSON from stdin, POSTs it to the relay, prints the relay's JSON.
// Relay down or slow: prints {} and exits 0 so the harness is never blocked.
const http = require('http');
const fs = require('fs');
const path = require('path');

const harness = process.argv[2] || 'claude';
const done = (out) => { process.stdout.write(out || '{}'); process.exit(0); };

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'aw.local.json'), 'utf8')); } catch { /* no config */ }
const token = process.env.AW_TOKEN || cfg.token || '';
const port = Number(process.env.AW_PORT) || Number(cfg.port) || 8765;
const holdS = Number(process.env.AW_HOLD_S) || 120;

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', send);
process.stdin.on('error', () => done('{}'));

function send() {
  let event = '';
  let tool = '';
  try {
    const j = JSON.parse(input);
    event = j.hook_event_name || j.hookEventName || '';
    tool = (j.toolCall && j.toolCall.name) || '';
  } catch { /* pass raw */ }
  // Only a PermissionRequest (claude, codex) or an antigravity run_command PreToolUse (the relay's
  // gated tools, adapters/antigravity.js) may be held; everything else is fire-and-forget fast.
  const holdable = event === 'PermissionRequest' || (harness === 'antigravity' && event === 'PreToolUse' && tool === 'run_command');
  const timeoutMs = holdable ? (holdS + 15) * 1000 : 2000;
  // Absolute deadline (not an idle timeout): a relay that accepts and then stalls cannot block the tool.
  setTimeout(() => done('{}'), timeoutMs).unref();
  const req = http.request({
    host: '127.0.0.1', port, method: 'POST', path: `/v1/hook/${encodeURIComponent(harness)}`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-AW-PID': String(process.pid), 'Content-Length': Buffer.byteLength(input) },
  }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { body += d; });
    res.on('end', () => {
      if (res.statusCode !== 200) return done('{}');
      try { JSON.parse(body); done(body); } catch { done('{}'); }
    });
  });
  req.on('error', () => done('{}'));
  req.end(input);
}
