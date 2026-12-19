#!/usr/bin/env node
'use strict';
// Simulated sessions for agent-watch P0.
//   node sim.js                     walk: codex + antigravity (+ --with-claude) sessions through every state via hook POSTs
//   node sim.js --scenario f3b      static F3b mockup state (injected, backdated, never stalls)
//   node sim.js --clear             remove injected (f3b) sessions
//   node sim.js --approve <id> [--deny | --choice <label>]   write a reply command to RTDB inbox (like the watch)
// Options: --silence <s>  how long the long-running codex session stays silent (default AW_STALL_AFTER_S + 30, else 150)
const fs = require('fs');
const path = require('path');

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'aw.local.json'), 'utf8'));
const PORT = Number(process.env.AW_PORT) || Number(cfg.port) || 8765;
const BASE = `http://127.0.0.1:${PORT}`;
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : d; };
const has = (name) => args.includes(name);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const ROOT = 'C:\\work'; // placeholder root for the fake sessions' cwd

async function api(method, p, body, timeoutS = 10) {
  const res = await fetch(BASE + p, {
    method,
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutS * 1000),
  });
  return res.json();
}

const log = (who, msg) => console.log(`${new Date().toISOString().slice(11, 19)} [${who}] ${msg}`);

// ---------------- f3b static scenario ----------------

const F3B = [
  {
    harness: 'claude', native_id: 'f3b0a01e', cwd: `${ROOT}\\agent-watch`, state: 'needs_input', state_age_s: 240, phase: 'tool',
    title: 'build the wear module',
    ask: { kind: 'approval', text: 'Bash: gradlew :wear:assembleDebug', options: ['approve', 'deny'] },
    messages: [
      { role: 'user', text: 'Wire the complication data source to the snapshot stream and build the wear module.' },
      { role: 'agent', text: 'I added SnapshotRepository and hooked the three row slots to it. The ring slot reads the urgency order from D1.' },
      { role: 'user', text: 'Good. Make sure the label is cut at 12 characters.' },
      { role: 'agent', text: 'Done, labels are ellipsised at 12. I need to run the Wear build to check the manifest merges cleanly.' },
      { role: 'agent', text: 'Waiting for approval: Bash gradlew :wear:assembleDebug' },
    ],
  },
  {
    harness: 'codex', native_id: 'f3b0b02c', cwd: `${ROOT}\\seed`, state: 'stalled', state_age_s: 120, progress_age_s: 720, phase: 'tool',
    title: 'run the integration suite',
    messages: [
      { role: 'user', text: 'Run the integration suite and fix whatever breaks in the importer.' },
      { role: 'agent', text: 'Two failures in importer_test: the date parser rejects ISO week dates. Fixing that first.' },
      { role: 'agent', text: 'Parser fixed. Re-running the full integration suite now, this usually takes a few minutes.' },
      { role: 'user', text: 'ok, ping me when it is green' },
    ],
  },
  {
    harness: 'antigravity', native_id: 'f3b0c03a', cwd: `${ROOT}\\arcane-duel`, state: 'error', state_age_s: 120,
    title: 'bake the arena lighting',
    last_error: 'server_error: API Error: 529 overloaded',
    messages: [
      { role: 'user', text: 'Bake the arena lighting and export the preview renders.' },
      { role: 'agent', text: 'Lightmaps for the north arena are baked. Starting the south arena bake.' },
      { role: 'user', text: 'Use the warmer key light from yesterday.' },
      { role: 'agent', text: 'Switched to the warm key light preset and restarted the south bake.' },
      { role: 'agent', text: 'API Error: 529 overloaded. The request could not be completed.' },
    ],
  },
  {
    harness: 'claude', native_id: 'f3b0d04e', cwd: `${ROOT}\\umbra`, state: 'working', state_age_s: 540, progress_age_s: 20, phase: 'model',
    title: 'refactor the shader graph loader',
    messages: [
      { role: 'user', text: 'Refactor the shader graph loader so it streams nodes instead of loading the whole file.' },
      { role: 'agent', text: 'Plan: split parsing from graph building, add a node iterator, keep the old API as a thin wrapper.' },
      { role: 'user', text: 'Keep the wrapper, yes.' },
      { role: 'agent', text: 'Parser split is done, 14 tests pass. Now converting the graph builder to consume the iterator.' },
    ],
  },
  {
    harness: 'codex', native_id: 'f3b0e05c', cwd: `${ROOT}\\relay-bench`, state: 'working', state_age_s: 300, progress_age_s: 8, phase: 'tool',
    title: 'benchmark the SSE reconnect path',
    messages: [
      { role: 'user', text: 'Benchmark the SSE reconnect path under packet loss.' },
      { role: 'agent', text: 'Set up a netem profile with 5% loss and a 200 ms jitter. Running 50 reconnect cycles.' },
      { role: 'agent', text: 'First 20 cycles: median reconnect 1.4 s, worst 6.2 s. Continuing.' },
      { role: 'user', text: 'Also try 10% loss after this run.' },
      { role: 'agent', text: 'Will do. 35 of 50 cycles done.' },
    ],
  },
  {
    harness: 'claude', native_id: 'f3b0f06e', cwd: `${ROOT}\\dotfiles`, state: 'done', state_age_s: 360,
    title: 'tidy the shell aliases',
    messages: [
      { role: 'user', text: 'Remove the aliases I no longer use and sort the rest.' },
      { role: 'agent', text: 'Found 9 aliases with no use in the last 90 days of history. Listing them before removing.' },
      { role: 'user', text: 'Remove all 9.' },
      { role: 'agent', text: 'Removed 9 aliases and sorted the remaining 31 alphabetically. Shell starts cleanly.' },
    ],
  },
];

// ---------------- walk scenario (real hook path) ----------------

function hook(harness, payload, timeoutS = 10) {
  return api('POST', `/v1/hook/${harness}`, payload, timeoutS);
}

function codexSession(nativeId, cwd) {
  const base = { session_id: nativeId, cwd, transcript_path: null, model: 'gpt-5.5' };
  return (name, extra = {}, t) => hook('codex', { ...base, hook_event_name: name, ...extra }, t);
}

// Real agy payload shape (agy 1.6.0): camelCase, `toolCall: { id, name, args }`, and no reply text in
// any hook: the relay reads it from `transcriptPath`, so the walk writes a transcript like agy's.
function agySession(nativeId, cwd) {
  const transcriptPath = path.join(require('os').tmpdir(), `aw-sim-${nativeId}.jsonl`);
  fs.writeFileSync(transcriptPath, '');
  const base = { conversationId: nativeId, rootConversationId: nativeId, cwd, workspacePaths: [cwd], transcriptPath };
  const h = (name, extra = {}, t) => hook('antigravity', { ...base, hookEventName: name, ...extra }, t);
  h.step = (type, content) => fs.appendFileSync(transcriptPath, JSON.stringify({ type, status: 'DONE', content, created_at: new Date().toISOString() }) + '\n');
  return h;
}

function approveHint(id) {
  return `approve from the watch, or: node sim.js --approve ${id}`;
}

async function walkCodexSeed(silenceS) {
  const who = 'codex seed';
  const id = 'c0dexa11';
  const h = codexSession(id, `${ROOT}\\seed`);
  await h('SessionStart', { source: 'startup' });
  log(who, 'idle');
  await sleep(3);
  await h('UserPromptSubmit', { prompt: 'Migrate the importer to the new schema and run the tests.' });
  log(who, 'working');
  for (const tool of ['Read', 'Edit', 'Edit']) {
    await h('PreModelRequest'); await sleep(2); await h('PostModelRequest', { status: 'ok' });
    await h('PreToolUse', { tool_name: tool, tool_input: { file_path: 'src/importer.rs' } }); await sleep(2);
    await h('PostToolUse', { tool_name: tool });
  }
  log(who, `needs_input: held PermissionRequest (${approveHint(`codex:${id}`)}; falls through after the relay hold)`);
  const out = await h('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'cargo test --workspace' } }, 600);
  const decision = out && out.hookSpecificOutput && out.hookSpecificOutput.decision;
  log(who, `PermissionRequest answered: ${decision ? decision.behavior : 'no decision (hold released)'}`);
  if (!decision || decision.behavior === 'allow') {
    await h('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'cargo test --workspace' } }); await sleep(4);
    await h('PostToolUse', { tool_name: 'Bash' });
  }
  await h('Stop', { last_assistant_message: 'Importer migrated to schema v3. All 212 tests pass; two fixtures were updated for the renamed columns.' });
  log(who, 'done');
  await sleep(10);
  await h('UserPromptSubmit', { prompt: 'Now run the full end-to-end import of the production dump.' });
  await h('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'cargo run --release -- import dump.sql' } });
  log(who, `working, then silent for ${silenceS}s (relay marks stalled after its AW_STALL_AFTER_S)`);
  await sleep(silenceS);
  await h('PostToolUse', { tool_name: 'Bash' });
  log(who, 'progress again -> working');
  await h('PreModelRequest'); await sleep(2);
  await h('PostModelRequest', { status: 'failed', error: 'stream disconnected before completion' });
  log(who, 'error (failed model request)');
}

async function walkCodexBench() {
  const who = 'codex relay-bench';
  const h = codexSession('c0dexb22', `${ROOT}\\relay-bench`);
  await h('SessionStart', { source: 'startup' });
  await sleep(6);
  await h('UserPromptSubmit', { prompt: 'Benchmark the SSE reconnect path under packet loss.' });
  log(who, 'working');
  for (let i = 0; i < 6; i++) {
    await h('PreToolUse', { tool_name: 'Bash', tool_input: { command: `./bench.sh --loss 5 --cycle ${i}` } }); await sleep(3);
    await h('PostToolUse', { tool_name: 'Bash' });
  }
  await h('Interrupt', {});
  log(who, 'interrupted -> idle');
}

async function walkAgy() {
  const who = 'antigravity arcane-duel';
  const h = agySession('a9e7c33d', `${ROOT}\\arcane-duel`);
  const prompt1 = 'Add a mana cost preview to the spell cards.';
  await h('SessionStart', { lastUserInput: prompt1 });
  await sleep(2);
  h.step('USER_INPUT', prompt1);
  await h('PreInvocation', { lastUserInput: prompt1, invocationNum: 0 });
  log(who, 'working');
  await h('PreToolUse', { lastUserInput: prompt1, toolCall: { id: 'c1', name: 'view_file', args: { AbsolutePath: 'ui/SpellCard.tsx' } } }); await sleep(2);
  await h('PostToolUse', { lastUserInput: prompt1, toolCall: { id: 'c1', name: 'view_file' }, error: '' });
  await h('PreToolUse', { lastUserInput: prompt1, toolCall: { id: 'c2', name: 'write_to_file', args: { TargetFile: 'ui/SpellCard.tsx' } } }); await sleep(2);
  await h('PostToolUse', { lastUserInput: prompt1, toolCall: { id: 'c2', name: 'write_to_file' }, error: '' });
  await h('PostInvocation', { lastUserInput: prompt1 });
  h.step('PLANNER_RESPONSE', 'Spell cards now show the mana cost in the top-right corner, greyed out when unaffordable.');
  await h('Stop', { lastUserInput: prompt1, fullyIdle: true, terminationReason: 'NO_TOOL_CALL', error: '' });
  log(who, 'done');
  await sleep(8);
  const prompt2 = 'Run the UI tests.';
  h.step('USER_INPUT', prompt2);
  await h('PreInvocation', { lastUserInput: prompt2, invocationNum: 0 });
  const id = 'antigravity:a9e7c33d';
  log(who, `run_command PreToolUse held while away (approve from the watch, or: node sim.js --approve ${id} [--deny]); at the desk the relay only suspects an approval after AW_APPROVAL_SUSPECT_S`);
  const out = await h('PreToolUse', { lastUserInput: prompt2, toolCall: { id: 'c3', name: 'run_command', args: { CommandLine: 'npm test -- ui' } } }, 600);
  log(who, `PreToolUse answered: ${(out && out.decision) || 'no decision (hold released)'}`);
  if (out && out.decision === 'deny') {
    h.step('PLANNER_RESPONSE', 'The test run was denied, so I did not run the UI tests.');
    await h('Stop', { lastUserInput: prompt2, fullyIdle: true, terminationReason: 'NO_TOOL_CALL', error: '' });
    log(who, 'done (denied)');
    return;
  }
  await sleep(5);
  await h('PostToolUse', { lastUserInput: prompt2, toolCall: { id: 'c3', name: 'run_command' }, error: '' });
  log(who, 'tool finished -> working');
  await sleep(3);
  await h('Stop', { lastUserInput: prompt2, fullyIdle: true, terminationReason: 'ERROR', error: 'model_overloaded' });
  log(who, 'error');
}

async function walkClaude() {
  const who = 'claude umbra (fake)';
  const id = 'c1a0de44-sim';
  const base = { session_id: id, cwd: `${ROOT}\\umbra`, transcript_path: null };
  const h = (name, extra = {}, t) => hook('claude', { ...base, hook_event_name: name, ...extra }, t);
  await h('SessionStart', { source: 'startup' });
  await sleep(4);
  await h('UserPromptSubmit', { prompt: 'Which shader loader should I keep?' });
  await h('PreToolUse', { tool_name: 'Grep', tool_input: { pattern: 'ShaderLoader' } }); await sleep(2);
  await h('PostToolUse', { tool_name: 'Grep' });
  log(who, `needs_input: AskUserQuestion via held PermissionRequest (node sim.js --approve claude:${id.slice(0, 8)} --choice Streaming)`);
  const input = { questions: [{ question: 'Which loader should stay?', header: 'Loader', options: [{ label: 'Streaming' }, { label: 'Legacy' }], multiSelect: false }] };
  const out = await h('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: input }, 600);
  log(who, `answer: ${JSON.stringify(out)}`);
  await h('PostToolUse', { tool_name: 'AskUserQuestion' });
  await h('Stop', { last_assistant_message: 'Keeping the streaming loader; the legacy one is now a thin wrapper.' });
  log(who, 'done');
}

async function writeInbox(cmd) {
  const url = `${cfg.db}/aw/${cfg.secret}/inbox/${cmd.reply_id}.json?ns=${cfg.ns}`;
  await fetch(url, { method: 'PUT', body: JSON.stringify(cmd) });
  console.log(`wrote inbox/${cmd.reply_id}`);
}

async function main() {
  if (has('--clear')) { console.log(await api('DELETE', '/v1/sim/sessions')); return; }
  const approve = opt('--approve', null) || opt('--deny', null);
  if (approve) {
    const s = (await api('GET', '/v1/sessions')).sessions.find((x) => x.id === approve);
    if (!s || !s.ask) { console.log('no open ask for', approve); return; }
    const choice = opt('--choice', null);
    const kind = choice ? 'choice' : has('--deny') ? 'deny' : 'approve';
    await writeInbox({ type: 'reply', reply_id: `r-${Date.now()}`, session_id: approve, ask_id: s.ask.id, kind, choice: choice || undefined, source: 'phone', sent_at: new Date().toISOString() });
    return;
  }
  const scenario = opt('--scenario', 'walk');
  if (scenario === 'f3b') {
    const r = await api('PUT', '/v1/sim/sessions', { sessions: F3B });
    console.log(`f3b scenario loaded (${F3B.length} sessions, relay now has ${r.sessions})`);
    return;
  }
  const stall = Number(process.env.AW_STALL_AFTER_S);
  const silenceS = Number(opt('--silence', stall ? stall + 30 : 150));
  const jobs = [walkCodexSeed(silenceS), walkCodexBench(), walkAgy()];
  if (has('--with-claude')) jobs.push(walkClaude());
  await Promise.all(jobs);
  console.log('walk finished');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
