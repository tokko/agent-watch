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
fs.writeFileSync(stub, `require('fs').appendFileSync(${JSON.stringify(launches)}, JSON.stringify(process.argv.slice(2)) + '\\n'); setTimeout(() => {}, Number(process.env.AW_STUB_MS) || ${STUB_MS});`);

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
  const resultPut = req.method === 'PUT' && /\/results\/[^/]+\.json/.test(req.url);
  if (chaos && chaos.left > 0 && (resultPut || (req.method === 'DELETE' && /\/inbox\//.test(req.url))) && chaos.rnd() < chaos.p) {
    chaos.left--; res.writeHead(503); res.end('injected failure'); return;
  }
  // slow per-reply result lookups (an older relay looked each reply up before routing it)
  if (chaos && req.method === 'GET' && /\/results\/[^/]+\.json/.test(req.url) && !req.delayed) {
    req.delayed = true; req.pause();
    setTimeout(() => { req.resume(); proxy.emit('request', req, res); }, Math.floor(chaos.rnd() * 400));
    return;
  }
  const u = new URL(req.url, realDb);
  const up = http.request(u, { method: req.method, headers: { ...req.headers, host: u.host } }, (ur) => {
    if (resultPut && ur.statusCode === 200) recordResult(req.url, Buffer.concat(body).toString());
    res.writeHead(ur.statusCode, ur.headers); ur.pipe(res);
  });
  up.on('error', () => res.destroy());
  res.on('close', () => up.destroy()); // ends the upstream SSE stream with the relay's
  const body = [];
  if (resultPut) { req.on('data', (c) => body.push(c)); req.on('end', () => up.end(Buffer.concat(body))); } else req.pipe(up);
});
// every result PUT that reached RTDB, in order, per reply_id (for the interleaving check)
const resultPuts = new Map();
function recordResult(url, body) {
  const id = decodeURIComponent(/\/results\/([^/]+)\.json/.exec(url)[1]);
  try { const st = JSON.parse(body).status; if (!resultPuts.has(id)) resultPuts.set(id, []); resultPuts.get(id).push(st); } catch { /* ignore */ }
}
let chaos = null; // { p, left, rnd }: random 503s on result PUTs and inbox DELETEs

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rt = (p) => `${realDb}/aw/${cfg.secret}/${p}.json?ns=${cfg.ns}`;
const launchCount = () => (fs.existsSync(launches) ? fs.readFileSync(launches, 'utf8').trim().split('\n').filter(Boolean).length : 0);

let relay = null;
let relayEnv = {}; // extra env for the relay (the interleaving check runs it with fast ticks)
async function startRelay() {
  relay = spawn(process.execPath, ['relay.js'], {
    cwd: RELAY_DIR,
    env: { ...process.env, AW_CONFIG: cfgPath, AW_PORT: String(cfg.port), AW_HOLD_S: '20', AW_CODEX_JS: stub, AW_RESUME_WAIT_S: String(RESUME_WAIT_S), ...relayEnv },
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

  // 8. Transient RTDB failures writing the result do not strand the inbox command.
  {
    const native = uuid();
    await codexSession(native)('SessionStart', { source: 'startup' });
    const id = `chk-strand-${Date.now()}`;
    failNext.set(`PUT results/${id}`, 2);
    await fetch(rt(`inbox/${id}`), { method: 'PUT', body: JSON.stringify({ type: 'control', op: 'never_stall', session_id: `codex:${native}`, reply_id: id, sent_at: new Date().toISOString() }) });
    const r = await waitResult(id);
    assert.strictEqual(failNext.size, 0, 'the write failures were injected');
    assert.strictEqual(r && r.status, 'delivered', 'handled on retry');
    for (let i = 0; i < 30 && (await (await fetch(rt(`inbox/${id}`))).json()); i++) await sleep(100);
    assert.strictEqual(await (await fetch(rt(`inbox/${id}`))).json(), null, 'inbox entry consumed');
    console.log('ok 8  failed result writes are retried, command not stranded');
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
    failNext.set('GET /aw/' + cfg.secret + '/results.json', 2); // loading the persisted results fails twice at start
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

  // 12. Randomized interleavings: concurrent inbox arrivals for several sessions, random RTDB
  // failures (result PUTs, inbox DELETEs), fast ticks, acknowledges, resumed turns reporting, and
  // hard relay restarts. Per seed: every reply ends in exactly one final status that never changes,
  // no text is resumed twice, and each session's texts are resumed in arrival order.
  {
    const seeds = Number(process.env.AW_CHECK_SEEDS) || 6;
    relayEnv = { AW_TICK_MS: '200', AW_STUB_MS: '300', AW_RESUME_WAIT_S: '3' };
    await stopRelay(); await startRelay();
    for (let seed = 1; seed <= seeds; seed++) await fuzzSeed(seed);
    chaos = null; relayEnv = {};
    console.log(`ok 12 ${seeds} randomized interleavings: one final result per reply, never changed; no double resume; per-session FIFO`);
  }
}

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

async function fuzzSeed(seed) {
  const rnd = mulberry32(seed * 7919);
  const pick = (n) => Math.floor(rnd() * n);
  chaos = { p: 0.2, left: 25, rnd };
  const tag = `fz${seed}-${Date.now().toString(36)}`;
  const nat = Array.from({ length: 3 }, () => uuid());
  const sent = new Map(); // session index -> [{ id, text }] in arrival (PUT completion) order
  const all = []; // every reply_id sent (texts and acks)
  const quiet = (p) => p.catch(() => {}); // hooks fail while the relay restarts
  const H = (i) => codexSession(nat[i]);
  // sessions: ended (resumable) or still running (texts queue until it ends)
  const running = nat.map(() => rnd() < 0.5);
  for (let i = 0; i < nat.length; i++) {
    if (running[i]) await H(i)('UserPromptSubmit', { prompt: 'p' });
    else { await H(i)('SessionStart', { source: 'startup' }); await H(i)('Stop', { last_assistant_message: 'x' }); await H(i)('SessionEnd', { reason: 'other' }); }
  }
  const restartAt = rnd() < 0.6 ? 300 + pick(1500) : -1;
  const restart = restartAt < 0 ? Promise.resolve() : sleep(restartAt).then(async () => { await stopRelay(); await startRelay(); });
  // per session: a random sequence, sent one after another (its arrival order); sessions run concurrently
  await Promise.all(nat.map(async (n, i) => {
    sent.set(i, []);
    const steps = 3 + pick(4);
    for (let k = 0; k < steps; k++) {
      await sleep(pick(250));
      const r = rnd();
      if (r < 0.7) {
        const id = `${tag}-s${i}-${k}`;
        const text = `t-${id}`;
        await fetch(rt(`inbox/${id}`), { method: 'PUT', body: JSON.stringify({ type: 'reply', reply_id: id, session_id: `codex:${n}`, kind: 'text', text, source: 'phone', sent_at: new Date().toISOString() }) });
        sent.get(i).push({ id, text }); all.push(id);
      } else if (r < 0.8) {
        const id = `${tag}-ack${i}-${k}`;
        await fetch(rt(`inbox/${id}`), { method: 'PUT', body: JSON.stringify({ type: 'control', reply_id: id, session_id: `codex:${n}`, op: 'ack', source: 'phone', sent_at: new Date().toISOString() }) });
        all.push(id);
      } else if (r < 0.9 && running[i]) {
        running[i] = false; // the running turn ends: queued texts become deliverable
        await quiet(H(i)('Stop', { last_assistant_message: 'y' })); await quiet(H(i)('SessionEnd', { reason: 'other' }));
      } else {
        // a resumed turn reports and ends
        await quiet(H(i)('SessionStart', { source: 'resume' })); await quiet(H(i)('Stop', { last_assistant_message: 'z' })); await quiet(H(i)('SessionEnd', { reason: 'other' }));
      }
    }
    if (running[i]) { running[i] = false; await quiet(H(i)('Stop', { last_assistant_message: 'y' })); await quiet(H(i)('SessionEnd', { reason: 'other' })); }
  }));
  await restart;
  // wait until every reply has a final result and the inbox is empty
  const final = new Map();
  for (let i = 0; i < 400; i++) {
    const res = (await (await fetch(rt('results'))).json()) || {};
    const inbox = (await (await fetch(rt('inbox'))).json()) || {};
    const pending = all.filter((id) => !res[id] || !['delivered', 'failed', 'expired'].includes(res[id].status));
    if (!pending.length && !Object.keys(inbox).some((k) => k.startsWith(tag))) { for (const id of all) final.set(id, res[id]); break; }
    if (i === 399) assert.fail(`seed ${seed}: not settled: ${pending.map((id) => `${id}=${res[id] && res[id].status}`).join(', ')}; inbox ${Object.keys(inbox).filter((k) => k.startsWith(tag))}`);
    await sleep(100);
  }
  // stubs record themselves once node is up (can take a moment); then a late write would show up too
  const readLaunched = () => fs.readFileSync(launches, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((a) => String(a[a.length - 1])).filter((x) => x.startsWith(`t-${tag}`));
  const delivered = all.filter((id) => final.get(id).status === 'delivered').map((id) => `t-${id}`);
  for (let i = 0; i < 100 && !delivered.every((x) => readLaunched().includes(x)); i++) await sleep(100);
  await sleep(600);
  const launchedTexts = readLaunched();
  // no double delivery
  assert.strictEqual(new Set(launchedTexts).size, launchedTexts.length, `seed ${seed}: a text was resumed twice: ${launchedTexts}`);
  for (const id of all) {
    const r = final.get(id);
    const puts = resultPuts.get(id) || [];
    const first = puts.findIndex((st) => ['delivered', 'failed', 'expired'].includes(st));
    assert.ok(first >= 0, `seed ${seed}: ${id} has no final write (${puts})`);
    assert.ok(puts.slice(first).every((st) => st === puts[first]), `seed ${seed}: ${id} final status changed: ${puts}`);
    assert.strictEqual(r.status, puts[first], `seed ${seed}: ${id} stored ${r.status}, first final ${puts[first]}`);
    if (id.includes('-ack')) continue;
    const isLaunched = launchedTexts.includes(`t-${id}`);
    if (r.status === 'delivered') assert.ok(isLaunched, `seed ${seed}: ${id} delivered but never resumed`);
    if (isLaunched) assert.ok(r.status === 'delivered' || r.error === 'relay_restarted_during_resume', `seed ${seed}: ${id} resumed but ${r.status} (${r.error})`);
  }
  // per-session FIFO: resumed texts appear in arrival order
  for (const [i, list] of sent) {
    const order = list.map((x) => x.text);
    const got = launchedTexts.filter((x) => order.includes(x));
    const idx = got.map((x) => order.indexOf(x));
    assert.ok(idx.every((v, k) => k === 0 || v > idx[k - 1]), `seed ${seed}: session ${i} resumed out of order: ${got} (sent ${order})`);
  }
  chaos = null;
  if (process.env.AW_CHECK_VERBOSE) {
    const count = (st) => all.filter((id) => final.get(id).status === st).length;
    console.log(`   seed ${seed}: ${all.length} replies, ${launchedTexts.length} resumed, delivered ${count('delivered')} failed ${count('failed')} expired ${count('expired')}${restartAt >= 0 ? ', restart' : ''}`);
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
