'use strict';
// Offline check of the FCM transport: JWT/OAuth request shape and signature, token caching, the HTTP v1
// message body, and the 4.4 message rules. A throwaway RSA key and a local mock stand in for Google.
// Run: node services/relay/test/transport.check.js
const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fcm = require('../lib/transport-fcm');
const tr = require('../lib/transport');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const sa = {
  type: 'service_account', project_id: 'demo-project', private_key_id: 'kid123', private_key: pem,
  client_email: 'relay@demo-project.iam.gserviceaccount.com', token_uri: 'https://oauth2.googleapis.com/token',
};
const dec = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

function checkJwt(assertion, aud, nowS) {
  const [h, c, sig] = assertion.split('.');
  assert.ok(h && c && sig, 'three JWT segments');
  assert.deepStrictEqual(dec(h), { alg: 'RS256', typ: 'JWT', kid: 'kid123' });
  const claims = dec(c);
  assert.strictEqual(claims.iss, sa.client_email);
  assert.strictEqual(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
  assert.strictEqual(claims.aud, aud);
  if (nowS) assert.strictEqual(claims.iat, nowS);
  assert.strictEqual(claims.exp - claims.iat, 3600, 'exp = iat + 1 h (Google maximum)');
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig, 'base64url')), 'RS256 signature verifies');
}

async function checkMake() {
  const mkSess = (id, state, extra = {}) => ({
    id, harness: 'claude', label: id, title: id, state, state_since: `2026-12-18T10:0${state.length % 10}:00Z`,
    last_event_at: '2026-12-18T10:00:00Z', last_progress_at: '2026-12-18T10:00:00Z', reply_caps: ['open'], flags: {}, ...extra,
  });
  const mkSnap = (rev, ss) => ({ rev, sent_at: 'x', presence: 'away', notifier: 'watch', sessions: Object.fromEntries(ss.map((x) => [x.id, x])) });
  const settle = () => new Promise((ok) => setTimeout(ok, 30));
  const calls = [];
  const drops = [];
  const plan = {}; // token -> queued failures
  const fake = {
    projectId: 'fake',
    async send(m) {
      calls.push(m);
      const f = plan[m.token] && plan[m.token].shift();
      if (f) throw Object.assign(new Error(f.message || 'fail'), f);
      return 'projects/fake/messages/1';
    },
  };
  const devs = { 'watch-1': { kind: 'watch', fcm_token: 'W' }, 'phone-1': { kind: 'phone', fcm_token: 'P' } };
  const t = tr.make({}, { get: async () => devs }, () => {}, {
    sender: fake, sleep: async () => {}, debounceMs: 0,
    deleteIfToken: async (name, token) => { drops.push([name, token]); return true; },
  });
  const ask = { id: 'a-1', kind: 'approval', text: 'Bash: ls', options: ['approve', 'deny'], held: true };

  t.publish(mkSnap(1, [mkSess('claude:a', 'working')]));
  await settle();
  assert.deepStrictEqual(calls.map((m) => `${m.token}:${m.data.t}:${m.high ? 'H' : 'N'}`).sort(), ['P:state:N', 'W:state:N'], 'first snapshot: state, no alert storm');

  calls.length = 0;
  plan.W = [{ status: 503, retryable: true, code: 'UNAVAILABLE' }];
  t.publish(mkSnap(2, [mkSess('claude:a', 'needs_input', { ask })]));
  await settle();
  const w = calls.filter((m) => m.token === 'W');
  const p = calls.filter((m) => m.token === 'P');
  assert.strictEqual(w.length, 2, '503 is retried');
  assert.ok(w.every((m) => m.data.t === 'alert' && m.high), 'watch (notifier) gets the high-priority alert');
  assert.deepStrictEqual(p.map((m) => `${m.data.t}:${m.high ? 'H' : 'N'}:${m.collapse}`), ['state:N:aw_state'], 'phone gets a normal collapsible state, never high');

  calls.length = 0;
  plan.P = [{ status: 404, code: 'UNREGISTERED', unregistered: true }];
  plan.W = [{ status: 400, code: 'INVALID_ARGUMENT', retryable: false }];
  t.publish(mkSnap(3, [mkSess('claude:a', 'done')]));
  await settle();
  assert.deepStrictEqual(drops, [['phone-1', 'P']], 'UNREGISTERED deletes only if the stored token is still the failed one');
  assert.strictEqual(calls.filter((m) => m.token === 'W').length, 1, 'non-retryable errors are not retried');

  calls.length = 0;
  let release;
  plan.W = [{ status: 503, retryable: true }];
  const slow = tr.make({}, { get: async () => devs }, () => {}, {
    sender: fake, debounceMs: 0, deleteIfToken: async () => true,
    sleep: () => new Promise((ok) => { release = ok; }),
  });
  slow.publish(mkSnap(10, [mkSess('codex:b', 'working')]));
  await settle(); // state rev 10 to W failed, waiting in backoff
  slow.publish(mkSnap(11, [mkSess('codex:b', 'idle')]));
  await settle(); // rev 11 dispatched
  release();
  await settle();
  const revsW = calls.filter((m) => m.token === 'W').map((m) => m.data.rev);
  assert.deepStrictEqual(revsW, ['10', '11'], 'a state retry superseded by a newer snapshot is dropped');
  console.log('ok  transport: notifier routing (phone never high), bounded retry, conditional UNREGISTERED delete, supersede');
}

async function main() {
  // 1. Token request, offline.
  const r = fcm.tokenRequest(sa, 1766000000);
  assert.strictEqual(r.url, 'https://oauth2.googleapis.com/token');
  assert.strictEqual(r.method, 'POST');
  assert.strictEqual(r.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const form = new URLSearchParams(r.body);
  assert.deepStrictEqual([...form.keys()].sort(), ['assertion', 'grant_type']);
  assert.strictEqual(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  checkJwt(form.get('assertion'), sa.token_uri, 1766000000);
  console.log('ok  token request: form body, JWT header/claims, RS256 signature');

  // 2. End to end against a local mock of the token endpoint and FCM.
  const seen = { token: 0, sends: [] };
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      if (req.url === '/token') {
        seen.token++;
        assert.strictEqual(req.headers['content-type'], 'application/x-www-form-urlencoded');
        const f = new URLSearchParams(b);
        checkJwt(f.get('assertion'), `http://127.0.0.1:${srv.address().port}/token`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ access_token: 'ya29.mock', expires_in: 3599, token_type: 'Bearer' }));
      }
      if (req.url === '/v1/projects/demo-project/messages:send') {
        seen.sends.push({ auth: req.headers.authorization, body: JSON.parse(b) });
        const tok = JSON.parse(b).message.token;
        if (tok === 'expire-once' && !seen.expired) {
          seen.expired = true;
          res.writeHead(401, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED' } }));
        }
        if (tok === 'notfound') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', message: 'Requested entity was not found.' } }));
        }
        if (tok === 'busy') {
          res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '7' });
          return res.end(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNAVAILABLE' }] } }));
        }
        const unreg = tok === 'dead';
        res.writeHead(unreg ? 404 : 200, { 'Content-Type': 'application/json' });
        return res.end(unreg ? JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }) : JSON.stringify({ name: 'projects/demo-project/messages/1' }));
      }
      res.writeHead(404); res.end();
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const s = fcm.sender({ ...sa, token_uri: `${base}/token` }, { fcmBase: base });
  const name = await s.send({ token: 'tok-a', data: { t: 'alert', rev: '7' }, high: true, ttlS: 3600 });
  await s.send({ token: 'tok-b', data: { t: 'state', rev: '8' }, high: false, collapse: 'aw_state', ttlS: 600 });
  assert.strictEqual(name, 'projects/demo-project/messages/1');
  assert.strictEqual(seen.token, 1, 'access token cached across sends');
  assert.strictEqual(seen.sends[0].auth, 'Bearer ya29.mock');
  assert.deepStrictEqual(seen.sends[0].body, { message: { token: 'tok-a', data: { t: 'alert', rev: '7' }, android: { priority: 'HIGH', ttl: '3600s' } } });
  assert.deepStrictEqual(seen.sends[1].body.message.android, { priority: 'NORMAL', ttl: '600s', collapse_key: 'aw_state' });
  await assert.rejects(s.send({ token: 'dead', data: { t: 'state' }, ttlS: 600 }), (e) => e.unregistered === true && e.status === 404 && e.code === 'UNREGISTERED');
  await assert.rejects(s.send({ token: 'notfound', data: { t: 'state' }, ttlS: 600 }), (e) => e.unregistered === false && e.code === 'NOT_FOUND' && !e.retryable);
  await assert.rejects(s.send({ token: 'busy', data: { t: 'state' }, ttlS: 600 }), (e) => e.retryable === true && e.retryAfterS === 7 && !e.unregistered);
  const tokensBefore = seen.token;
  await s.send({ token: 'expire-once', data: { t: 'state' }, ttlS: 600 });
  assert.strictEqual(seen.token, tokensBefore + 1, '401 refreshes the access token and retries once');
  srv.close();
  console.log('ok  mock round trip: one token fetch, Bearer auth, HTTP v1 body, priority/ttl/collapse, error codes, 401 refresh+retry');

  // 2b. Key loading never echoes file content.
  // Temp file: AW_CHECK_TMP, else the system temp dir, else the git-ignored services/relay/.tmp.
  let tmp = null;
  for (const root of [process.env.AW_CHECK_TMP, os.tmpdir(), path.join(__dirname, '..', '.tmp')].filter(Boolean)) {
    const f = path.join(root, `aw-bad-key-${process.pid}.json`);
    try { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(f, '{"private_key": "-----BEGIN PRIVATE KEY-----SECRETFRAGMENT'); tmp = f; break; } catch { /* next */ }
  }
  if (tmp) {
    assert.throws(() => fcm.loadKey(tmp), (e) => /not valid JSON/.test(e.message) && !/SECRETFRAGMENT|BEGIN/.test(e.message));
    fs.unlinkSync(tmp);
    assert.throws(() => fcm.loadKey(tmp), (e) => /no service account at/.test(e.message));
    console.log('ok  loadKey: malformed and missing key files give sanitized errors');
  } else {
    console.log('skipped  loadKey: no writable temp dir; set AW_CHECK_TMP to a writable directory');
  }

  // 2c. Relay transport against a fake sender/db: routing, retry, UNREGISTERED, supersede.
  await checkMake();

  // 3. Message rules (4.4).
  const sess = (id, state, extra = {}) => ({
    id, harness: 'claude', label: id, title: id, state, state_since: '2026-12-18T10:00:00Z',
    last_event_at: '2026-12-18T10:00:00Z', last_progress_at: '2026-12-18T10:00:00Z', reply_caps: ['open'], open_url: `agentwatch://s/${id}`,
    flags: { bg: false, long: false, blind: true }, ...extra,
  });
  const snap = (rev, ss) => ({ rev, sent_at: '2026-12-18T10:00:00Z', presence: 'away', notifier: 'watch', sessions: Object.fromEntries(ss.map((x) => [x.id, x])) });
  const a = snap(1, [sess('claude:a', 'working'), sess('codex:b', 'idle')]);
  const b = snap(2, [sess('claude:a', 'needs_input', { ask: { id: 'a-1', kind: 'approval', text: 'Bash: ls', options: ['approve', 'deny'], held: true }, last_message: 'hi' }), sess('codex:b', 'idle')]);
  const al = tr.alertsBetween(a, b);
  assert.deepStrictEqual(al.map((c) => c.id), ['claude:a']);
  const am = tr.alertMessage(b, al[0]);
  assert.strictEqual(am.high, true);
  assert.strictEqual(am.data.kind, 'needs_input');
  assert.strictEqual(am.data.title, 'Claude needs approval');
  assert.strictEqual(am.data.body, 'Bash: ls');
  assert.strictEqual(am.data.ask_id, 'a-1', 'alert carries the ask it is about');
  assert.ok(Object.values(am.data).every((v) => typeof v === 'string'), 'FCM data values are strings');
  assert.strictEqual(JSON.parse(am.data.snap).sessions['claude:a'].last_message, 'hi');
  const sm = tr.stateMessage(b);
  assert.strictEqual(sm.collapse, 'aw_state');
  assert.strictEqual(JSON.parse(sm.data.snap).sessions['claude:a'].last_message, undefined, 'last_message only rides with alerts');
  // activity timestamps alone are not a visible change
  const c = JSON.parse(JSON.stringify(a));
  c.sessions['claude:a'].last_event_at = '2026-12-18T10:05:00Z';
  assert.strictEqual(tr.visibleKey(c), tr.visibleKey(a));
  assert.notStrictEqual(tr.visibleKey(b), tr.visibleKey(a));
  // same ask again: no second alert; new ask: alert
  assert.strictEqual(tr.alertsBetween(b, b).length, 0);
  const d = JSON.parse(JSON.stringify(b)); d.sessions['claude:a'].ask.id = 'a-2';
  assert.strictEqual(tr.alertsBetween(b, d).length, 1);
  // too big: state -> pull, alert keeps its text but drops the snapshot
  const big = snap(3, Array.from({ length: 30 }, (_, i) => sess(`codex:${i}`, 'working', { title: 'x'.repeat(60) })));
  big.sessions['codex:0'].state = 'done';
  assert.deepStrictEqual(tr.stateMessage(big).data, { t: 'pull', rev: '3' });
  const bigAlert = tr.alertMessage(big, big.sessions['codex:0']);
  assert.strictEqual(bigAlert.data.snap, undefined);
  assert.ok(tr.dataBytes(bigAlert.data) <= tr.MAX_DATA_BYTES);
  console.log(`ok  4.4 rules: alert/state/pull, collapse, size fallback (state message for 2 sessions = ${tr.dataBytes(sm.data)} B)`);
}

main().catch((e) => { console.error('FAIL', e); process.exit(1); });
