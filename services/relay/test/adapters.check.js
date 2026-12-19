'use strict';
// Checks the relay's reply routing against fake codex / antigravity hooks (review findings 1, 2, 3, 5, 6, 7).
// Starts a second relay on its own port and its own RTDB secret (the live relay is not touched) and a
// stub in place of codex.js, so no harness runs. Needs the RTDB emulator (db/ns from aw.local.json,
// default http://127.0.0.1:9000, demo-agentwatch). Run: node services/relay/test/adapters.check.js
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const RELAY_DIR = path.join(__dirname, '..');
const STUB_MS = 9000; // how long a stub resume "runs"
const RESUME_WAIT_S = 2;
let base = {};
try { base = JSON.parse(fs.readFileSync(path.join(RELAY_DIR, '..', '..', 'aw.local.json'), 'utf8')); } catch { /* defaults */ }
// The relay config, the codex stub and its launch log are files. Temp dir: AW_CHECK_TMP, else
// os.tmpdir(), else the git-ignored services/relay/.tmp. With none writable the check is skipped.
const tmpRoots = [process.env.AW_CHECK_TMP, os.tmpdir(), path.join(RELAY_DIR, '.tmp')].filter(Boolean);
let tmp = null;
for (const root of tmpRoots) {
  try { fs.mkdirSync(root, { recursive: true }); tmp = fs.mkdtempSync(path.join(root, 'aw-adapters-check-')); break; } catch { /* next */ }
}
if (!tmp) {
  console.log(`skipped: no writable temp dir (tried ${tmpRoots.join(', ')}); set AW_CHECK_TMP to a writable directory`);
  process.exit(0);
}
const realDb = (base.db || 'http://127.0.0.1:9000').replace(/\/+$/, '');
const cfg = {
  secret: `test-${crypto.randomBytes(6).toString('hex')}`,
  token: crypto.randomBytes(16).toString('hex'),
  db: null, // the fault proxy below, set once it listens
  ns: base.ns || 'demo-agentwatch',
  port: 18000 + Math.floor(Math.random() * 1000),
};
const cfgPath = path.join(tmp, 'aw.test.json');
const launches = path.join(tmp, 'launches.txt');
const stub = path.join(tmp, 'codex-stub.js');
// stands in for codex.js: records its argv, then stays alive like a running resume would
fs.writeFileSync(stub, `require('fs').appendFileSync(${JSON.stringify(launches)}, JSON.stringify(process.argv.slice(2)) + '\\n'); setTimeout(() => {}, ${STUB_MS});`);

// Pass-through proxy between the relay and RTDB that fails chosen requests ("METHOD url-part" -> times)
// or holds them back once ("METHOD url-part" -> ms).
const failNext = new Map();
const delayNext = new Map();
const proxy = http.createServer((req, res) => {
  for (const [f, ms] of delayNext) {
    const [m, part] = f.split(' ');
    if (req.method === m && req.url.includes(part)) {
      delayNext.delete(f);
      const body = [];
      req.on('data', (c) => body.push(c));
      req.on('end', () => setTimeout(() => {
        const u = new URL(req.url, realDb);
        const up = http.request(u, { method: req.method, headers: { ...req.headers, host: u.host } }, (ur) => { res.writeHead(ur.statusCode, ur.headers); ur.pipe(res); });
        up.on('error', () => res.destroy());
        up.end(Buffer.concat(body));
      }, ms));
      return;
    }
  }
  for (const [f, n] of failNext) {
    const [m, part] = f.split(' ');
    if (req.method === m && req.url.includes(part)) {
      if (n > 1) failNext.set(f, n - 1); else failNext.delete(f);
      res.writeHead(503); res.end('injected failure'); return;
    }
  }
  const u = new URL(req.url, realDb);
  const up = http.request(u, { method: req.method, headers: { ...req.headers, host: u.host } }, (ur) => { res.writeHead(ur.statusCode, ur.headers); ur.pipe(res); });
  up.on('error', () => res.destroy());
  res.on('close', () => up.destroy()); // ends the upstream SSE stream with the relay's
  req.pipe(up);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rt = (p) => `${realDb}/aw/${cfg.secret}/${p}.json?ns=${cfg.ns}`;
const launchCount = () => (fs.existsSync(launches) ? fs.readFileSync(launches, 'utf8').trim().split('\n').filter(Boolean).length : 0);

let relay = null;
async function startRelay() {
  relay = spawn(process.execPath, ['relay.js'], {
    cwd: RELAY_DIR,
    env: { ...process.env, AW_CONFIG: cfgPath, AW_PORT: String(cfg.port), AW_HOLD_S: '20', AW_CODEX_JS: stub, AW_RESUME_WAIT_S: String(RESUME_WAIT_S) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  relay.stdout.on('data', (d) => { out += d; if (process.env.AW_CHECK_VERBOSE) process.stdout.write(`  relay| ${d}`); });
  relay.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 300 && !/relay on 127/.test(out); i++) await sleep(100);
  assert.ok(/relay on 127/.test(out), `relay did not start:\n${out}`);
  for (let i = 0; i < 50 && !/inbox stream connected/.test(out); i++) await sleep(100);
}
async function stopRelay() {
  if (!relay) return;
  const p = relay; relay = null;
  p.kill();
  await new Promise((r) => p.once('exit', r));
}

function api(method, p, body) {
  return fetch(`http://127.0.0.1:${cfg.port}${p}`, {
    method, headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', ...(body && body.headers) },
    body: body && body.json ? JSON.stringify(body.json) : undefined,
  }).then((r) => r.json());
}
const hook = (harness, payload, headers) => api('POST', `/v1/hook/${harness}`, { json: payload, headers });
const session = async (id) => (await api('GET', '/v1/sessions')).sessions.find((s) => s.id === id);
// Resolves with the hook output, or 'pending' if the hook is still held after `ms`.
const settled = (p, ms = 300) => Promise.race([p, sleep(ms).then(() => 'pending')]);

let seq = 0;
async function send(cmd, prefix = 'chk') {
  const reply_id = `${prefix}-${Date.now()}-${++seq}`;
  const full = { type: 'reply', reply_id, source: 'phone', sent_at: new Date().toISOString(), ...cmd };
  await fetch(rt(`inbox/${reply_id}`), { method: 'PUT', body: JSON.stringify(full) });
  return reply_id;
}
const reply = async (cmd, status) => waitResult(await send(cmd), status);
// tick-driven outcomes (queued delivery, expiry) need up to one 5 s tick: pass tries ~ 120
async function waitResult(replyId, status, tries = 60) {
  for (let i = 0; i < tries; i++) {
    const r = await (await fetch(rt(`results/${replyId}`))).json();
    if (r && (!status || r.status === status) && r.status !== 'queued') return r;
    if (r && r.status === 'queued' && status === 'queued') return r;
    await sleep(100);
  }
  return (await (await fetch(rt(`results/${replyId}`))).json());
}

const uuid = () => crypto.randomUUID();
function codexSession(nativeId, cwd = tmp) {
  return (name, extra = {}, headers) => hook('codex', { session_id: nativeId, cwd, transcript_path: null, model: 'test-model', hook_event_name: name, ...extra }, headers);
}
const permission = (h, cmd, headers) => h('PermissionRequest', { tool_name: 'Bash', tool_input: { command: cmd } }, headers);

async function main() {
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  cfg.db = `http://127.0.0.1:${proxy.address().port}`;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg));
  await startRelay();

  // 8. A transient RTDB failure on the result lookup does not strand the inbox command.
  {
    const native = uuid();
    await codexSession(native)('SessionStart', { source: 'startup' });
    const id = `chk-strand-${Date.now()}`;
    failNext.set(`GET results/${id}`, 1);
    await fetch(rt(`inbox/${id}`), { method: 'PUT', body: JSON.stringify({ type: 'control', op: 'never_stall', session_id: `codex:${native}`, reply_id: id, sent_at: new Date().toISOString() }) });
    const r = await waitResult(id);
    assert.strictEqual(failNext.size, 0, 'the lookup failure was injected');
    assert.strictEqual(r && r.status, 'delivered', 'handled on retry');
    for (let i = 0; i < 30 && (await (await fetch(rt(`inbox/${id}`))).json()); i++) await sleep(100);
    assert.strictEqual(await (await fetch(rt(`inbox/${id}`))).json(), null, 'inbox entry consumed');
    console.log('ok 8  failed result lookup is retried, command not stranded');
  }

  // 5. Sessions are keyed by the full native id: same first and last 8 hex digits stay two sessions.
  {
    const a = '01a28b3d-0000-7000-8000-0000aaaa1234';
    const b = '01a28b3d-1111-7000-8000-1111aaaa1234';
    await codexSession(a)('SessionStart', { source: 'startup' });
    await codexSession(b)('SessionStart', { source: 'startup' });
    assert.ok(await session(`codex:${a}`), 'session a');
    assert.ok(await session(`codex:${b}`), 'session b is separate');
    console.log('ok 5  colliding short ids stay separate sessions');
  }

  // 1. Concurrent asks: each held hook answers only its own ask; approving B never authorizes A.
  {
    const h = codexSession(uuid());
    await h('UserPromptSubmit', { prompt: 'p' });
    const pA = permission(h, 'echo A', { 'X-AW-PID': String(process.pid) }); // A also triggers PID attribution
    await sleep(20);
    const pB = permission(h, 'echo B');
    const outA = await settled(pA, 3000);
    assert.deepStrictEqual(outA, {}, 'A is released without a decision once B supersedes it');
    const s = (await api('GET', '/v1/sessions')).sessions.find((x) => x.ask && x.ask.text === 'Bash: echo B');
    assert.ok(s, 'B is the open ask');
    assert.deepStrictEqual(s.held_asks, [s.ask.id], 'only B is held');
    const r = await reply({ session_id: s.id, kind: 'approve', ask_id: s.ask.id });
    assert.strictEqual(r.status, 'delivered');
    assert.strictEqual((await pB).hookSpecificOutput.decision.behavior, 'allow');
    console.log('ok 1  concurrent asks: A released empty, approval reaches only B');
  }

  // 2 + 3. Reply kind must fit the ask; ask_id is required and must match; only approve allows.
  let staleAskId;
  {
    const h = codexSession(uuid());
    await h('UserPromptSubmit', { prompt: 'p' });
    const p = permission(h, 'rm -rf build');
    await sleep(200);
    const s = (await api('GET', '/v1/sessions')).sessions.find((x) => x.ask && x.ask.text === 'Bash: rm -rf build');
    assert.match(s.ask.id, /^a-[0-9a-z]+-\d+$/, 'ask id carries the relay start epoch');
    staleAskId = s.ask.id;
    let r = await reply({ session_id: s.id, kind: 'choice', choice: 'deny', ask_id: s.ask.id });
    assert.strictEqual(r.status, 'failed'); assert.strictEqual(r.error, 'not_a_choice');
    r = await reply({ session_id: s.id, kind: 'choice', choice: 'approve', ask_id: s.ask.id });
    assert.strictEqual(r.error, 'not_a_choice');
    r = await reply({ session_id: s.id, kind: 'approve' });
    assert.strictEqual(r.error, 'missing_ask_id');
    r = await reply({ session_id: s.id, kind: 'approve', ask_id: 'a-0-1' });
    assert.strictEqual(r.status, 'expired');
    r = await reply({ session_id: s.id, kind: 'text', text: 'hi', ask_id: 'a-0-1' });
    assert.strictEqual(r.status, 'expired', 'text with a stale ask_id');
    assert.strictEqual(await settled(p), 'pending', 'still held after all rejected replies');
    r = await reply({ session_id: s.id, kind: 'deny', ask_id: s.ask.id });
    assert.strictEqual(r.status, 'delivered');
    assert.strictEqual((await p).hookSpecificOutput.decision.behavior, 'deny');

    const conv = uuid();
    const ag = (name, extra = {}) => hook('antigravity', { conversationId: conv, rootConversationId: conv, cwd: tmp, workspacePaths: [tmp], hookEventName: name, ...extra });
    await ag('PreInvocation', { lastUserInput: 'p', invocationNum: 0 });
    const pa = ag('PreToolUse', { toolCall: { id: 'c1', name: 'run_command', args: { CommandLine: 'mkdir x' } } });
    await sleep(200);
    const sa = await session(`antigravity:${conv}`);
    r = await reply({ session_id: sa.id, kind: 'choice', choice: 'deny', ask_id: sa.ask.id });
    assert.strictEqual(r.error, 'not_a_choice');
    r = await reply({ session_id: sa.id, kind: 'approve', ask_id: sa.ask.id });
    assert.strictEqual((await pa).decision, 'auto_approve');
    const pa2 = ag('PreToolUse', { toolCall: { id: 'c2', name: 'run_command', args: { CommandLine: 'mkdir y' } } });
    await sleep(200);
    const sa2 = await session(`antigravity:${conv}`);
    await reply({ session_id: sa2.id, kind: 'deny', ask_id: sa2.ask.id });
    assert.strictEqual((await pa2).decision, 'deny');
    console.log('ok 2  choice "deny"/"approve" on an approval fails; only approve allows (codex + antigravity)');
    console.log('ok 3a ask_id required and matched for decisions, checked on text');
  }

  // 6. Resume: missing cwd fails before "delivered"; a second reply waits for the first resume.
  const resumeId = uuid();
  let firstReply;
  {
    const gone = codexSession(uuid(), path.join(tmp, 'no-such-dir'));
    await gone('SessionStart', { source: 'startup' }); await gone('Stop', { last_assistant_message: 'x' }); await gone('SessionEnd', { reason: 'other' });
    const sg = (await api('GET', '/v1/sessions')).sessions.find((x) => x.cwd === path.join(tmp, 'no-such-dir'));
    let r = await reply({ session_id: sg.id, kind: 'text', text: 'go on' });
    assert.strictEqual(r.status, 'failed'); assert.strictEqual(r.error, 'resume_failed');
    assert.strictEqual(launchCount(), 0);

    const h = codexSession(resumeId);
    await h('SessionStart', { source: 'startup' }); await h('Stop', { last_assistant_message: 'done' }); await h('SessionEnd', { reason: 'other' });
    const sid = `codex:${resumeId}`;
    firstReply = `chk-replay-${Date.now()}`;
    await fetch(rt(`inbox/${firstReply}`), { method: 'PUT', body: JSON.stringify({ type: 'reply', reply_id: firstReply, session_id: sid, kind: 'text', text: 'one', source: 'phone', sent_at: new Date().toISOString() }) });
    r = await waitResult(firstReply);
    const launchedAt = Date.now();
    assert.strictEqual(r.status, 'delivered'); assert.strictEqual(r.via, 'resume');
    const two = await send({ session_id: sid, kind: 'text', text: 'two' });
    r = await waitResult(two, 'queued');
    assert.strictEqual(r.status, 'queued', 'second reply waits while the first resume is running');
    // the stub never reports and is still running: after RESUME_WAIT_S the queued reply fails, no second launch
    r = await waitResult(two, null, 120);
    assert.strictEqual(r.status, 'failed'); assert.strictEqual(r.error, 'resume_unconfirmed');
    assert.ok(Date.now() - launchedAt < STUB_MS, 'failed while the first resume was still running');
    for (let i = 0; i < 100 && launchCount() < 1; i++) await sleep(100); // a cold node start can take seconds
    assert.strictEqual(launchCount(), 1, 'no competing resume launched');
    const args = JSON.parse(fs.readFileSync(launches, 'utf8').trim().split('\n')[0]);
    assert.deepStrictEqual(args.slice(-5), ['-m', 'test-model', '--', resumeId, 'one']);
    // once the first resumed process has exited (STUB_MS after it recorded itself), the next reply resumes again
    await sleep(Math.max(0, fs.statSync(launches).mtimeMs + STUB_MS + 1500 - Date.now()));
    r = await reply({ session_id: sid, kind: 'text', text: 'three' });
    assert.strictEqual(r.status, 'delivered'); assert.strictEqual(r.via, 'resume');
    for (let i = 0; i < 30 && launchCount() < 2; i++) await sleep(100); // the stub records itself once node is up
    assert.strictEqual(launchCount(), 2);
    console.log('ok 6  missing cwd -> failed; no second resume while one runs (unconfirmed -> failed); next resume after exit');
  }

  // 3c. Queued text keeps its ask_id: if that ask is gone by delivery time it expires, nothing launches.
  {
    const h = codexSession(uuid());
    await h('UserPromptSubmit', { prompt: 'p' });
    const p1 = permission(h, 'echo q1');
    await sleep(200);
    const s = (await api('GET', '/v1/sessions')).sessions.find((x) => x.ask && x.ask.text === 'Bash: echo q1');
    // its inbox deletion fails 3 times: the retries (1, 2, 4 s) outlive the tick that expires it
    const id = `chk-q1-${Date.now()}`;
    failNext.set(`DELETE inbox/${id}`, 3);
    await fetch(rt(`inbox/${id}`), { method: 'PUT', body: JSON.stringify({ type: 'reply', reply_id: id, session_id: s.id, kind: 'text', text: 'answer to q1', ask_id: s.ask.id, source: 'phone', sent_at: new Date().toISOString() }) });
    assert.strictEqual((await waitResult(id, 'queued')).status, 'queued', 'session still running: text queued');
    const p2 = permission(h, 'echo q2'); // a different ask replaces q1
    await sleep(200);
    await h('SessionEnd', { reason: 'other' }); // now resumable
    await Promise.all([p1, p2]);
    const r = await waitResult(id, null, 120);
    assert.strictEqual(r.status, 'expired'); assert.strictEqual(r.error, 'ask_changed');
    assert.strictEqual(launchCount(), 2, 'no resume for the stale answer');
    for (let i = 0; i < 120 && (await (await fetch(rt(`inbox/${id}`))).json()); i++) await sleep(100);
    assert.strictEqual(failNext.size, 0, 'deletion failures were injected');
    assert.strictEqual(await (await fetch(rt(`inbox/${id}`))).json(), null, 'inbox entry consumed by a retry');
    const after = await (await fetch(rt(`results/${id}`))).json();
    assert.strictEqual(after.status, 'expired', 'the deletion retry did not rewrite "queued" over the terminal result');
    console.log('ok 3c queued text is re-checked against its ask at delivery');
    console.log('ok 9  a failed inbox deletion is retried alone; a terminal result never regresses to queued');
  }

  // 7 + 3. Restart: a replayed reply_id is not executed again; ask ids differ from before.
  {
    await stopRelay();
    await startRelay();
    await fetch(rt(`inbox/${firstReply}`), { method: 'PUT', body: JSON.stringify({ type: 'reply', reply_id: firstReply, session_id: `codex:${resumeId}`, kind: 'text', text: 'one', source: 'phone', sent_at: new Date().toISOString() }) });
    for (let i = 0; i < 50 && (await (await fetch(rt(`inbox/${firstReply}`))).json()); i++) await sleep(100);
    assert.strictEqual(await (await fetch(rt(`inbox/${firstReply}`))).json(), null, 'replayed inbox entry consumed');
    assert.strictEqual(launchCount(), 2, 'replay after restart did not launch again');
    console.log('ok 7  replayed reply_id after restart is skipped');

    const h = codexSession(uuid());
    await h('UserPromptSubmit', { prompt: 'p' });
    const p = permission(h, 'echo restart');
    await sleep(200);
    const s = (await api('GET', '/v1/sessions')).sessions.find((x) => x.ask && x.ask.text === 'Bash: echo restart');
    assert.notStrictEqual(s.ask.id, staleAskId);
    assert.notStrictEqual(s.ask.id.split('-')[1], staleAskId.split('-')[1], 'new epoch after restart');
    const r = await reply({ session_id: s.id, kind: 'approve', ask_id: staleAskId });
    assert.strictEqual(r.status, 'expired', 'an ask id from before the restart does not match');
    await reply({ session_id: s.id, kind: 'deny', ask_id: s.ask.id });
    await p;
    console.log('ok 3b ask ids are unique across restarts');
  }

  // 10. Two queued texts are both kept and delivered in order, one resume at a time.
  {
    const native = uuid();
    const h = codexSession(native);
    const sid = `codex:${native}`;
    await h('UserPromptSubmit', { prompt: 'p' });
    const idA = await send({ session_id: sid, kind: 'text', text: 'first' });
    const idB = await send({ session_id: sid, kind: 'text', text: 'second' });
    assert.strictEqual((await waitResult(idA, 'queued')).status, 'queued');
    assert.strictEqual((await waitResult(idB, 'queued')).status, 'queued');
    const before = launchCount();
    await h('Stop', { last_assistant_message: 'x' }); await h('SessionEnd', { reason: 'other' });
    let r = await waitResult(idA, null, 120);
    assert.strictEqual(r.status, 'delivered', 'first queued text delivered');
    assert.strictEqual((await (await fetch(rt(`results/${idB}`))).json()).status, 'queued', 'second still waits for the first resume');
    // the resumed run reports and ends; its process (the stub) exits after STUB_MS
    await h('SessionStart', { source: 'resume' }); await h('Stop', { last_assistant_message: 'y' }); await h('SessionEnd', { reason: 'other' });
    r = await waitResult(idB, null, 250);
    assert.strictEqual(r.status, 'delivered', 'second queued text delivered after the first resume exited');
    for (let i = 0; i < 30 && launchCount() < before + 2; i++) await sleep(100);
    const texts = fs.readFileSync(launches, 'utf8').trim().split('\n').slice(before).map((l) => JSON.parse(l).slice(-1)[0]);
    assert.deepStrictEqual(texts, ['first', 'second'], 'delivered in order, one launch each');
    console.log('ok 10 queued texts are a FIFO: both delivered in order, each with its own result');
  }

  // 11. A slow "queued" write cannot land after the later "expired" for the same reply.
  {
    const h = codexSession(uuid());
    await h('UserPromptSubmit', { prompt: 'p' });
    const p1 = permission(h, 'echo slow1');
    await sleep(200);
    const s = (await api('GET', '/v1/sessions')).sessions.find((x) => x.ask && x.ask.text === 'Bash: echo slow1');
    const id = `chk-slow-${Date.now()}`;
    delayNext.set(`PUT results/${id}`, 7000); // longer than a tick: the expiry is written meanwhile
    await fetch(rt(`inbox/${id}`), { method: 'PUT', body: JSON.stringify({ type: 'reply', reply_id: id, session_id: s.id, kind: 'text', text: 'late', ask_id: s.ask.id, source: 'phone', sent_at: new Date().toISOString() }) });
    await sleep(300);
    const p2 = permission(h, 'echo slow2'); // q1 is gone: the next tick expires the queued text
    await sleep(200);
    await h('SessionEnd', { reason: 'other' });
    await Promise.all([p1, p2]);
    for (let i = 0; i < 120 && (await (await fetch(rt(`inbox/${id}`))).json()); i++) await sleep(100);
    await sleep(500);
    const r = await (await fetch(rt(`results/${id}`))).json();
    assert.strictEqual(r && r.status, 'expired', 'final result is the terminal one, not the delayed "queued"');
    console.log('ok 11 result writes per reply_id are serialized; queued never lands after expired');
  }
}

main()
  .then(() => { console.log('all adapter checks passed'); })
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(async () => {
    await stopRelay();
    proxy.closeAllConnections(); proxy.close();
    await fetch(`${realDb}/aw/${cfg.secret}.json?ns=${cfg.ns}`, { method: 'DELETE' }).catch(() => {});
    // the last stub resume runs in tmp for STUB_MS after it was launched
    if (fs.existsSync(launches)) await sleep(Math.max(0, fs.statSync(launches).mtimeMs + STUB_MS + 1000 - Date.now()));
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.log(`left ${tmp}: ${e.code}`); }
  });
