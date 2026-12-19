'use strict';
// Transport (technical-spec T2/T3, 1.1 item 3, 4.4): turns every published snapshot into device pushes.
// Firebase: FCM HTTP v1 data messages to each token under RTDB devices/<name>. Without a
// service-account key the relay runs push-less (devices pull, or use the debug SSE fallback).
const os = require('os');
const path = require('path');
const fcm = require('./transport-fcm');

const ALERT_STATES = new Set(['needs_input', 'stalled', 'error', 'done']);
const MAX_DATA_BYTES = 3800; // FCM data payload limit is 4096 bytes (keys + values); keep a margin
const STATE_DEBOUNCE_MS = 3000;
const DEVICES_TTL_MS = 60000;
const TTL = { alert: 3600, state: 600 }; // 4.4

const HARNESS = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

function keyPath(cfg) {
  return cfg.fcm_service_account || path.join(process.env.USERPROFILE || os.homedir(), '.agentwatch', 'service-account.json');
}

/** What a device draws for a session. Activity timestamps and last_message never trigger a push (4.4, 5.5). */
function visibleKey(snap) {
  const out = [snap.notifier || ''];
  for (const id of Object.keys(snap.sessions || {}).sort()) {
    const c = snap.sessions[id];
    out.push([
      id, c.state, c.state_since, c.label, c.title, c.harness,
      c.ask ? `${c.ask.id}:${c.ask.held ? 1 : 0}` : '',
      (c.reply_caps || []).join(','),
      c.flags ? `${c.flags.bg ? 1 : 0}${c.flags.long ? 1 : 0}${c.flags.blind ? 1 : 0}` : '',
      c.state === 'stalled' ? c.last_progress_at : '',
    ].join('|'));
  }
  return out.join('\n');
}

/** Compact snapshot for a push: last_message only for the session the alert is about (4.1). */
function pushSnap(snap, alertId) {
  const sessions = {};
  for (const [id, c] of Object.entries(snap.sessions || {})) {
    const { last_message: lm, ...rest } = c;
    sessions[id] = id === alertId && lm ? { ...rest, last_message: lm } : rest;
  }
  return { rev: snap.rev, sent_at: snap.sent_at, presence: snap.presence, notifier: snap.notifier, sessions };
}

const dataBytes = (d) => Object.entries(d).reduce((n, [k, v]) => n + Buffer.byteLength(k) + Buffer.byteLength(v), 0);

function alertText(c, t = Date.now()) {
  const h = HARNESS[c.harness] || c.harness;
  switch (c.state) {
    case 'needs_input':
      return { title: `${h} needs ${c.ask && c.ask.kind === 'approval' ? 'approval' : 'you'}`, body: (c.ask && c.ask.text) || c.title || c.label };
    case 'stalled': {
      const m = Math.max(1, Math.round((t - Date.parse(c.last_progress_at)) / 60000));
      return { title: `${h} went silent`, body: `${c.label}: no progress for ${m} min` };
    }
    case 'error':
      return { title: `${h} hit an error`, body: c.last_message || c.label };
    default:
      return { title: `${h} is done`, body: c.last_message || c.label };
  }
}

/** One message per 4.4 row. Falls back to "pull" (state) or a snapshot-less alert when it does not fit. */
function stateMessage(snap) {
  const data = { t: 'state', rev: String(snap.rev), snap: JSON.stringify(pushSnap(snap)) };
  if (dataBytes(data) <= MAX_DATA_BYTES) return { data, high: false, collapse: 'aw_state', ttlS: TTL.state };
  return { data: { t: 'pull', rev: String(snap.rev) }, high: false, collapse: 'aw_state', ttlS: TTL.state };
}

function alertMessage(snap, c) {
  const { title, body } = alertText(c);
  const data = {
    t: 'alert', rev: String(snap.rev), session_id: c.id, kind: c.state,
    title, body: String(body || '').slice(0, 300), snap: JSON.stringify(pushSnap(snap, c.id)),
  };
  if (c.ask && c.ask.id) data.ask_id = String(c.ask.id); // devices bind actions to this ask only
  // Too big: keep the alert (so the high-priority push still yields a visible notification) and let the device pull.
  if (dataBytes(data) > MAX_DATA_BYTES) delete data.snap;
  return { data, high: true, ttlS: TTL.alert };
}

/** Alert transitions between two snapshots: entering an alert state, or a new ask while needs_input. */
function alertsBetween(prev, snap) {
  const out = [];
  for (const c of Object.values(snap.sessions || {})) {
    if (!ALERT_STATES.has(c.state)) continue;
    const p = prev && prev.sessions ? prev.sessions[c.id] : null;
    const newAsk = c.state === 'needs_input' && c.ask && !(p && p.ask && p.ask.id === c.ask.id);
    if (!p || p.state !== c.state || newAsk) out.push(c);
  }
  return out;
}

const BACKOFF_MS = [2000, 10000, 30000]; // bounded per-device retry for retryable FCM errors

const rtdbUrl = (cfg, p) => `${cfg.db.replace(/\/+$/, '')}/aw/${cfg.secret}/${p}.json?ns=${encodeURIComponent(cfg.ns)}`;

/**
 * Deletes devices/<name> only while it still holds `token` (RTDB conditional request: ETag +
 * if-match), so an UNREGISTERED answer for an old cached token never removes a newer one.
 */
async function deleteIfToken(cfg, name, token) {
  const u = rtdbUrl(cfg, `devices/${name}`);
  const r = await fetch(u, { headers: { 'X-Firebase-ETag': 'true' }, signal: AbortSignal.timeout(10000) });
  const cur = await r.json().catch(() => null);
  if (!r.ok || !cur || cur.fcm_token !== token) return false;
  const d = await fetch(u, { method: 'DELETE', headers: { 'if-match': r.headers.get('etag') }, signal: AbortSignal.timeout(10000) });
  return d.ok; // 412: rewritten meanwhile, keep it
}

/** opts (checks only): { sender, deleteIfToken, sleep, debounceMs } */
function make(cfg, db, log, opts = {}) {
  let sender = opts.sender || null;
  if (!sender) {
    try {
      sender = fcm.sender(fcm.loadKey(keyPath(cfg)));
    } catch (e) {
      log(`push: off (${e.message}); devices pull`);
      return { kind: 'none', publish() {} };
    }
  }
  log(`push: FCM HTTP v1, project ${sender.projectId}`);
  const sleep = opts.sleep || ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  const dropIfToken = opts.deleteIfToken || ((name, token) => deleteIfToken(cfg, name, token));
  const debounceMs = opts.debounceMs ?? STATE_DEBOUNCE_MS;

  let prev = null; // last published snapshot (alert detection)
  let pushedKey = null; // visible key of the last snapshot pushed
  let latest = null;
  let timer = null;
  let devices = null;
  let devicesAt = 0;
  let dispatchedRev = 0; // newest snapshot rev handed to FCM; older state retries are dropped

  async function targets() {
    for (let i = 0; ; i++) {
      try {
        if (!devices || Date.now() - devicesAt > DEVICES_TTL_MS) {
          const d = (await db.get('devices')) || {};
          devices = Object.entries(d).filter(([, v]) => v && v.fcm_token)
            .map(([name, v]) => ({ name, token: v.fcm_token, kind: v.kind || null }));
          devicesAt = Date.now();
        }
        return devices;
      } catch (e) {
        if (i >= BACKOFF_MS.length - 1) throw e;
        await sleep(BACKOFF_MS[i]);
      }
    }
  }

  async function deliver(dv, m) {
    for (let i = 0; ; i++) {
      if (m.data.t !== 'alert' && Number(m.data.rev) < dispatchedRev) return 'superseded';
      try {
        await sender.send({ ...m, token: dv.token });
        return 'sent';
      } catch (e) {
        if (e.unregistered) {
          devices = null;
          const gone = await dropIfToken(dv.name, dv.token).catch(() => false);
          log(`push -> ${dv.name}: token UNREGISTERED${gone ? ', device entry removed' : ''}`);
          return 'unregistered';
        }
        const retry = e.status === undefined || e.retryable; // network error, 429, 5xx, UNAVAILABLE...
        if (!retry || i >= BACKOFF_MS.length) {
          log(`push ${m.data.t} -> ${dv.name} failed: ${e.message}`);
          return 'failed';
        }
        await sleep(Math.max(BACKOFF_MS[i], (e.retryAfterS || 0) * 1000));
      }
    }
  }

  /** pick(device) -> message or null. A watch-direct (notifier) device gets alerts; others never high priority. */
  async function dispatch(rev, label, pick) {
    dispatchedRev = Math.max(dispatchedRev, rev);
    let list;
    try { list = await targets(); } catch (e) { log(`push ${label}: cannot read devices: ${e.message}`); return false; }
    const out = await Promise.all(list.map((dv) => { const m = pick(dv); return m ? deliver(dv, m) : null; }));
    log(`push ${label} rev ${rev} -> ${out.filter((x) => x === 'sent').length}/${out.filter(Boolean).length} device(s)`);
    return out.every((x) => x !== 'failed');
  }

  function flushState() {
    timer = null;
    const key = visibleKey(latest);
    if (key === pushedKey) return;
    pushedKey = key;
    const m = stateMessage(latest);
    dispatch(latest.rev, m.data.t, () => m)
      .then((ok) => { if (!ok && pushedKey === key) pushedKey = null; }) // let the next publish retry
      .catch((e) => log(`push failed: ${e.message}`));
  }

  return {
    kind: 'fcm',
    /** Called after every snapshot write. Alerts go now; other visible changes are coalesced. */
    publish(snap) {
      latest = snap;
      const alerts = prev ? alertsBetween(prev, snap) : []; // no alert storm on relay start
      prev = snap;
      if (alerts.length) {
        if (timer) { clearTimeout(timer); timer = null; }
        pushedKey = visibleKey(snap);
        const notifier = snap.notifier || 'watch';
        const st = stateMessage(snap); // non-notifier devices: one normal, collapsible update instead
        alerts.forEach((c, i) => {
          const am = alertMessage(snap, c);
          dispatch(snap.rev, `alert/${c.state}`, (dv) => (!dv.kind || dv.kind === notifier ? am : i === 0 ? st : null))
            .catch((e) => log(`push failed: ${e.message}`));
        });
        return;
      }
      if (!timer && visibleKey(snap) !== pushedKey) timer = setTimeout(flushState, debounceMs);
    },
  };
}

module.exports = { make, keyPath, visibleKey, pushSnap, stateMessage, alertMessage, alertsBetween, dataBytes, deleteIfToken, MAX_DATA_BYTES };
