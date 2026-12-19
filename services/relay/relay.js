#!/usr/bin/env node
'use strict';
// agent-watch relay (prototype P0). See relay/README.md.
// Hooks -> normalised events -> six-state machine + D15 stall rule -> RTDB
// (snapshot, alive_at, detail/<id>); RTDB inbox (SSE) -> commands -> results/<id>.
const http = require('http');
const fs = require('fs');
const path = require('path');
const procs = require('./lib/procs');
const rtdbLib = require('./lib/rtdb');
const adapters = require('./adapters'); // codex + antigravity (claude is inline below)

// AW_CONFIG: alternative config (test/adapters.check.js runs a second relay on its own secret)
const cfg = JSON.parse(fs.readFileSync(process.env.AW_CONFIG || path.join(__dirname, '..', '..', 'aw.local.json'), 'utf8'));
const num = (v, d) => (v !== undefined && v !== '' && !isNaN(Number(v)) ? Number(v) : d);
// Spec default is 8765; on this PC that port is taken by another tool, so aw.local.json `port` wins.
const PORT = num(process.env.AW_PORT, num(cfg.port, 8765));
const STALL_AFTER_S = num(process.env.AW_STALL_AFTER_S, 600);
const HOLD_S = num(process.env.AW_HOLD_S, 120);
const DONE_TTL_S = num(process.env.AW_DONE_TTL_S, 1800);
const SUSPECT_S = num(process.env.AW_APPROVAL_SUSPECT_S, 45);
const EXIT_GRACE_S = 30;
const IDLE_REMOVE_S = 12 * 3600;
const LONG_RUN_S = 7200;
const CMD_MAX_AGE_S = 600;
const QUEUE_MAX = 10; // queued text replies per session
const RESULT_TTL_S = 3600;
const TICK_MS = 5000;
const SAMPLE_EVERY = 3; // process sampling every 15 s
const CPU_FLOOR_S = 0.5; // per 60 s window
const RESUME_MODEL = process.env.AW_RESUME_MODEL || '';

const db = rtdbLib.make(cfg);
const sessions = new Map();
let rev = Date.now();
let away = true; // P0 has no presence detection: holds are on unless the watch sends control away=false
let askSeq = 0;
const ASK_EPOCH = Date.now().toString(36); // ask ids stay unique across relay restarts
const newAskId = () => `a-${ASK_EPOCH}-${++askSeq}`;
const results = new Map(); // reply_id -> written at (ms)
const inFlight = new Set();

const now = () => Date.now();
const iso = (t = now()) => new Date(t).toISOString();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const clip = (s, n) => {
  if (s == null) return null;
  s = String(s).replace(/\s+\n/g, '\n').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
const labelOf = (cwd) => {
  const b = cwd ? path.win32.basename(String(cwd).replace(/[\\/]+$/, '')) : 'session';
  return b.length > 12 ? b.slice(0, 11) + '…' : b;
};

// ---------- sessions ----------

function newSession(harness, nativeId, cwd) {
  const t = now();
  return {
    // full native id: short prefixes/suffixes collide (codex ids are time-ordered UUIDv7)
    id: `${harness}:${String(nativeId).replace(/[.$#[\]/]/g, '')}`,
    harness,
    native_id: String(nativeId),
    cwd: cwd || null,
    label: labelOf(cwd),
    title: labelOf(cwd),
    state: 'idle',
    state_since: t,
    last_event_at: t,
    last_progress_at: t,
    phase: null,
    liveness: 'blind',
    ask: null,
    last_message: null,
    last_error: null,
    messages: [],
    flags: { bg: false, long: false },
    // internal
    transcript: null,
    tstat: null,
    pid: null,
    pid_tries: 0,
    pid_gone_at: null,
    cpu: { prev: new Map(), win: [] },
    tool: null,
    holds: new Map(), // ask id -> { resolve, timer }: each held hook answers only its own ask
    queue: [], // text replies waiting for a resume, delivered in order (FIFO), each with its own result
    resuming: 0, // R3 launch time; blocks a second resume until the resumed process reports
    ended: false,
    sim: false,
    never_stall: false,
    stall_after_s: null,
    snooze_until: 0,
  };
}

function setState(s, st) {
  if (s.state !== st) {
    log(`${s.id} ${s.state} -> ${st}`);
    s.state = st;
    s.state_since = now();
  }
}

function progress(s) {
  s.last_progress_at = now();
  if (s.state === 'stalled') setState(s, 'working');
}

function pushMessage(s, role, text) {
  text = clip(text, 500);
  if (!text) return;
  const last = s.messages[s.messages.length - 1];
  if (last && last.role === role && last.text === text) return;
  s.messages.push({ role, text, at: iso() });
  if (s.messages.length > 20) s.messages.splice(0, s.messages.length - 20);
  if (role === 'agent') s.last_message = text;
}

// Releases the hold for `askId`, or every hold of the session when omitted.
function releaseHold(s, output, askId) {
  for (const [id, h] of [...s.holds]) {
    if (askId !== undefined && id !== askId) continue;
    s.holds.delete(id);
    clearTimeout(h.timer);
    if (s.ask && s.ask.id === id) s.ask.held = false;
    h.resolve(output || {});
  }
}

function removeSession(s) {
  releaseHold(s, {});
  sessions.delete(s.id);
  log(`${s.id} removed`);
}

// ---------- normalisation (§4.2) ----------

function summarizeInput(input) {
  if (!input || typeof input !== 'object') return '';
  return input.command || input.file_path || input.path || input.url || input.pattern || input.description || JSON.stringify(input);
}

function normalise(harness, raw) {
  const name = raw.hook_event_name || raw.hookEventName || raw.event || '';
  const tool = raw.tool_name || raw.toolName || raw.tool || null;
  const input = raw.tool_input || raw.toolInput || null;
  const lastMsg = raw.last_assistant_message || raw.lastAssistantMessage || null;
  // claude only; codex and antigravity are normalised in adapters/
  switch (name) {
    case 'SessionStart': return [{ t: 'session_start', source: raw.source }];
    case 'UserPromptSubmit': return [{ t: 'prompt', text: raw.prompt }];
    case 'PreModelRequest': return [{ t: 'model_start' }];
    case 'PostModelRequest':
      if (raw.status === 'failed') return [{ t: 'error', error: typeof raw.error === 'string' ? raw.error : JSON.stringify(raw.error || 'model request failed') }];
      return [{ t: 'model_end' }];
    case 'PreToolUse':
      if (tool === 'AskUserQuestion') return [{ t: 'tool_start', tool, input }, askFromQuestion(input, false)];
      return [{ t: 'tool_start', tool, input }];
    case 'PostToolUse':
    case 'PostToolUseFailure': return [{ t: 'tool_end' }];
    case 'PermissionRequest':
      if (tool === 'AskUserQuestion') return [askFromQuestion(input, true)];
      return [{ t: 'ask', kind: 'approval', text: `${tool}: ${summarizeInput(input)}`, options: ['approve', 'deny'], holdable: true, tool, input }];
    case 'PermissionDenied': return [{ t: 'ask_resolved' }];
    case 'Notification':
      if (['permission_prompt', 'agent_needs_input', 'elicitation_dialog'].includes(raw.notification_type)) {
        return [{ t: 'ask', kind: 'question', text: raw.message || raw.title || 'Needs input', options: [], soft: true }];
      }
      return [{ t: 'touch' }];
    case 'Elicitation': return [{ t: 'ask', kind: 'question', text: `${raw.mcp_server_name || 'MCP'}: ${raw.message || 'needs input'}`, options: [] }];
    case 'SubagentStart': return [{ t: 'subagent_start' }];
    case 'SubagentStop': return [{ t: 'touch' }];
    case 'Stop': return [{ t: 'turn_end', text: lastMsg, bg: Array.isArray(raw.background_tasks) && raw.background_tasks.length > 0 }];
    case 'StopFailure': return [{ t: 'error', error: raw.error || 'unknown', text: lastMsg }];
    case 'Interrupt': return [{ t: 'interrupt' }];
    case 'SessionEnd': return [{ t: 'session_end', reason: raw.reason }];
    default: return [{ t: 'touch' }];
  }
}

function askFromQuestion(input, holdable) {
  const q = (input && Array.isArray(input.questions) && input.questions[0]) || {};
  const options = Array.isArray(q.options) ? q.options.map((o) => (typeof o === 'string' ? o : o.label)).filter(Boolean) : [];
  return { t: 'ask', kind: 'choice', text: q.question || 'Question', options, holdable, tool: 'AskUserQuestion', input, question: q.question };
}

// ---------- state machine (§3.5) ----------

const ACTIVE = new Set(['working', 'needs_input', 'stalled']);

function toWorking(s) {
  // `error` too: a codex model request that failed and was retried keeps sending events
  if (['idle', 'done', 'error', 'needs_input', 'stalled'].includes(s.state)) {
    if (s.state === 'needs_input') { s.ask = null; releaseHold(s, {}); }
    setState(s, 'working');
    s.flags.bg = false;
  }
}

function apply(s, ev) {
  s.last_event_at = now();
  if (ev.t !== 'touch' || ACTIVE.has(s.state)) progress(s); // P1
  switch (ev.t) {
    case 'session_start':
      if (ev.source === 'resume' || s.ended) { s.ended = false; s.pid = null; s.pid_tries = 0; s.pid_gone_at = null; }
      break;
    case 'prompt': {
      const last = [...s.messages].reverse().find((m) => m.role === 'user');
      if (!(ev.dedupe && last && last.text === clip(ev.text, 500))) pushMessage(s, 'user', ev.text);
      s.title = `${labelOf(s.cwd)} · ${clip(String(ev.text || '').replace(/\s+/g, ' '), 40)}`;
      s.ask = null;
      releaseHold(s, {});
      s.last_error = null;
      setState(s, 'working');
      s.flags.bg = false;
      s.phase = 'model';
      break;
    }
    case 'model_start':
    case 'model_end':
      toWorking(s); s.phase = 'model'; break;
    case 'tool_start':
      toWorking(s); s.phase = 'tool'; s.tool = { name: ev.tool, at: now() }; break;
    case 'tool_end':
      toWorking(s); s.phase = 'model'; s.tool = null; break;
    case 'subagent_start':
      toWorking(s); s.phase = 'subagent'; break;
    case 'ask':
      if (ev.soft && s.state === 'needs_input') break; // Notification backup: keep the richer ask
      releaseHold(s, {});
      s.ask = { id: newAskId(), kind: ev.kind, text: clip(ev.text, 1000), options: ev.options || [], held: false, tool: ev.tool || null, input: ev.input || null, question: ev.question || null };
      ev.askId = s.ask.id; // lets the hook that raised it hold exactly this ask
      setState(s, 'needs_input');
      break;
    case 'ask_resolved':
      if (s.state === 'needs_input') { s.ask = null; releaseHold(s, {}); setState(s, 'working'); }
      break;
    case 'turn_end':
      releaseHold(s, {});
      s.ask = null;
      pushMessage(s, 'agent', ev.text);
      s.flags.bg = !!ev.bg;
      s.phase = ev.bg ? 'background' : null;
      s.tool = null;
      setState(s, 'done');
      break;
    case 'error':
      releaseHold(s, {});
      s.ask = null;
      s.last_error = clip(ev.text ? `${ev.error}: ${ev.text}` : ev.error, 500);
      s.phase = null;
      setState(s, 'error');
      break;
    case 'interrupt':
      releaseHold(s, {});
      s.ask = null;
      s.phase = null;
      setState(s, 'idle');
      break;
    case 'session_end':
      releaseHold(s, {});
      s.ended = true;
      if (ACTIVE.has(s.state)) { s.ask = null; setState(s, 'idle'); }
      break;
    default:
      break;
  }
}

// ---------- hook output (R1 / hook-hold) ----------

function renderHookOutput(s, ask, kind, choice) {
  const ad = adapters.get(s.harness);
  if (ad) return ad.holdOutput(ask, kind, choice);
  if (s.harness !== 'claude') return {};
  // Only an explicit approve (approval ask) or a choice (choice ask) allows; anything else denies.
  const decision = { behavior: 'deny', message: 'Denied by the user from the watch.' };
  if (kind === 'approve' && ask.kind === 'approval') { decision.behavior = 'allow'; delete decision.message; }
  if (kind === 'choice' && ask.kind === 'choice' && ask.input) {
    decision.behavior = 'allow'; delete decision.message;
    decision.updatedInput = { ...ask.input, answers: { [ask.question || ask.text]: choice } };
  }
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } };
}

// ---------- publishing ----------

function replyCaps(s) {
  const caps = [];
  if (s.state === 'needs_input' && s.ask) {
    const answerable = s.sim || (s.ask.held && s.holds.has(s.ask.id));
    if (answerable && (s.ask.kind === 'approval')) caps.push('approve', 'deny');
    if (answerable && s.ask.kind === 'choice') caps.push('choice');
  }
  if (s.sim || canResume(s)) caps.push('text');
  caps.push('open');
  return caps;
}

function compact(s) {
  const c = {
    id: s.id,
    harness: s.harness,
    label: s.label,
    title: s.title,
    state: s.state,
    state_since: iso(s.state_since),
    last_event_at: iso(s.last_event_at),
    last_progress_at: iso(s.last_progress_at),
    reply_caps: replyCaps(s),
    open_url: `agentwatch://s/${s.id}`,
    flags: { bg: !!s.flags.bg, long: !!s.flags.long, blind: s.liveness === 'blind' },
  };
  if (s.ask) c.ask = { id: s.ask.id, kind: s.ask.kind, text: clip(s.ask.text, 200), options: s.ask.options, held: !!s.ask.held };
  if (['needs_input', 'stalled', 'error', 'done'].includes(s.state) && s.last_message) c.last_message = clip(s.last_message, 200);
  return c;
}

function detail(s) {
  return {
    id: s.id,
    harness: s.harness,
    label: s.label,
    title: s.title,
    cwd: s.cwd,
    state: s.state,
    last_message: s.last_message,
    ask: s.ask ? { id: s.ask.id, kind: s.ask.kind, text: s.ask.text, options: s.ask.options, held: !!s.ask.held } : null,
    last_error: s.last_error,
    messages: s.messages,
  };
}

const transport = require('./lib/transport').make(cfg, db, log); // FCM pushes (4.4), or none without a key
let pubTimer = null;
let pubBusy = false;
let pubAgain = false;
const detailCache = new Map(); // id -> json string

function publish() {
  if (pubTimer) return;
  pubTimer = setTimeout(doPublish, 150);
}

async function doPublish() {
  pubTimer = null;
  if (pubBusy) { pubAgain = true; return; }
  pubBusy = true;
  try {
    const snap = { rev: ++rev, sent_at: iso(), presence: away ? 'away' : 'present', notifier: 'watch', sessions: {} };
    for (const s of sessions.values()) snap.sessions[s.id] = compact(s);
    await db.put('snapshot', snap);
    for (const s of sessions.values()) {
      const d = detail(s);
      const j = JSON.stringify(d);
      if (detailCache.get(s.id) !== j) {
        await db.put(`detail/${s.id}`, { rev, ...d });
        detailCache.set(s.id, j);
      }
    }
    for (const id of [...detailCache.keys()]) {
      if (!sessions.has(id)) { await db.del(`detail/${id}`); detailCache.delete(id); }
    }
    transport.publish(snap); // after detail/, so an alert's message prefetch reads the new messages
  } catch (e) {
    log(`publish failed: ${e.message}`);
    setTimeout(publish, 3000);
  } finally {
    pubBusy = false;
    if (pubAgain) { pubAgain = false; publish(); }
  }
}

async function heartbeat() {
  try { await db.put('alive_at', { '.sv': 'timestamp' }); } catch (e) { log(`alive_at failed: ${e.message}`); }
}

// ---------- hooks endpoint ----------

async function onHook(harness, raw, pidHeader, res) {
  const ad = adapters.get(harness);
  const nativeId = ad ? ad.nativeId(raw) : raw.session_id || raw.sessionId;
  if (!nativeId) return {};
  const cwd = ad ? ad.cwd(raw) : raw.cwd || null;
  const probe = newSession(harness, nativeId, cwd);
  let s = sessions.get(probe.id);
  if (!s) { s = probe; sessions.set(s.id, s); log(`${s.id} new (${cwd})`); }
  if (cwd && !s.cwd) { s.cwd = cwd; s.label = labelOf(cwd); }
  const tp = ad ? ad.transcript(raw) : raw.transcript_path;
  if (tp) s.transcript = tp;

  if (ad && ad.model(raw)) s.model = ad.model(raw); // R3 resumes with the session's own model
  // `gate` asks (antigravity PreToolUse) exist only while away: at the desk the harness asks itself.
  const evs = (ad ? ad.normalise(raw) : normalise(harness, raw)).filter((e) => !(e.gate && !away));
  const wasActive = ACTIVE.has(s.state);
  // A hook from an ended session means a new process resumed it; antigravity sends no SessionStart then.
  if (ad && s.ended && !evs.some((e) => e.t === 'session_start' || e.t === 'session_end')) apply(s, { t: 'session_start', source: 'resume' });
  for (const ev of evs) apply(s, ev);
  if (s.resuming) s.resume_seen = true; // the resumed process reported (or the old one is still going)
  // A new turn may come from a new process (a fast resume while the old pid still looks alive):
  // re-resolve the harness from this hook's ancestry and switch if it differs.
  const turnStart = evs.some((e) => e.t === 'session_start' || e.t === 'prompt') || (!wasActive && ACTIVE.has(s.state));

  // Harness PID attribution (3.2, via the shim's PID instead of the TCP owner table). Runs alongside
  // a hold; nothing is awaited between apply() and binding the hold to its ask.
  const attrib = attribute(s, harness, pidHeader, turnStart);

  const askEv = evs.find((e) => e.t === 'ask' && e.holdable);
  const ask = askEv && s.ask && s.ask.id === askEv.askId ? s.ask : null;
  if (!ask || !away) {
    await attrib; // keeps the shim (and so its parent chain) alive while the snapshot is taken
    publish();
    return {};
  }
  attrib.then(publish);
  ask.held = true;
  const id = ask.id;
  return new Promise((resolve) => {
    const h = { resolve: (out) => { resolve(out); publish(); }, timer: null };
    h.timer = setTimeout(() => { if (s.holds.get(id) === h) { log(`${s.id} hold ${id} timed out`); releaseHold(s, {}, id); } }, HOLD_S * 1000);
    s.holds.set(id, h);
    // hook process gone (harness killed, hook timeout): drop this hold only
    res.on('close', () => {
      if (!res.writableEnded && s.holds.get(id) === h) { log(`${s.id} hook for ${id} disconnected`); releaseHold(s, {}, id); }
    });
    log(`${s.id} holding ${ask.kind} ${id} up to ${HOLD_S}s`);
    publish();
  });
}

// recheck: a new turn started, so look again even if a pid is known.
async function attribute(s, harness, pidHeader, recheck) {
  if (!pidHeader || s.ended) return;
  if (recheck) s.pid_tries = 0;
  else if (s.pid || s.pid_tries >= 3) return;
  s.pid_tries++;
  const snap = await procs.snapshot(1500); // the shim gives up after 2 s
  const pid = procs.findHarness(snap, Number(pidHeader), harness);
  if (pid && pid !== s.pid) {
    if (s.pid) log(`${s.id} harness pid ${s.pid} -> ${pid} (new process)`);
    s.pid = pid; s.liveness = 'tree'; s.pid_gone_at = null; s.cpu = { prev: new Map(), win: [] }; log(`${s.id} harness pid ${pid}`);
  }
}

// ---------- commands (§4.5) ----------

// R3 is only valid once the session's own process has exited (tech-spec 2.3).
// A launched resume reserves the session until the launched process exits; never two at once.
// A reply queued behind a resume that has not reported within RESUME_WAIT_S fails instead of waiting.
const RESUME_WAIT_S = num(process.env.AW_RESUME_WAIT_S, 120);
const canResume = (s) => !s.sim && s.ended && !s.resuming && !!s.native_id && (s.harness === 'claude' || !!adapters.get(s.harness));

// Resolves the spawned ChildProcess (false: cwd missing, executable not found, ...).
function resume(s, text) {
  const ad = adapters.get(s.harness);
  if (ad) return ad.resume(s, text, log);
  const args = ['-p', '--resume', s.native_id];
  if (RESUME_MODEL) args.push('--model', RESUME_MODEL);
  args.push(text);
  return adapters.launch(s, 'claude', args, log);
}

// R3 with a reservation taken synchronously and a claim persisted (results/<reply_id> = queued)
// before the spawn, so neither a second reply nor a replay after a restart starts another resume.
async function startResume(s, text, replyId) {
  const at = now();
  s.resuming = at;
  s.resume_seen = false;
  try {
    await writeResult(replyId, s.id, { status: 'queued', via: 'resume' });
    const child = await resume(s, text);
    if (child) {
      // the reservation ends when this process exits (its turn is over), not after a fixed time
      child.once('exit', () => { if (s.resuming === at) { s.resuming = 0; log(`${s.id} resumed process exited`); } });
      pushMessage(s, 'user', text);
      return true;
    }
  } catch (e) {
    log(`${s.id} resume failed: ${e.message}`);
  }
  s.resuming = 0;
  return false;
}

async function routeReply(cmd, replyId) {
  const s = sessions.get(cmd.session_id);
  if (!s) return { status: 'failed', via: 'none', error: 'no_such_session' };
  const kind = cmd.kind;
  if (kind === 'approve' || kind === 'deny' || kind === 'choice') {
    if (!s.ask || s.state !== 'needs_input') return { status: 'expired', via: 'none', error: 'no_open_ask' };
    if (!cmd.ask_id) return { status: 'failed', via: 'none', error: 'missing_ask_id' };
    if (cmd.ask_id !== s.ask.id) return { status: 'expired', via: 'none', error: 'ask_changed' };
    const label = cmd.choice || cmd.text;
    // the reply kind must fit the ask: approve/deny only on approvals, choice only on choices
    if (kind === 'choice' && s.ask.kind !== 'choice') return { status: 'failed', via: 'none', error: 'not_a_choice' };
    if (kind === 'choice' && !s.ask.options.includes(label)) return { status: 'failed', via: 'none', error: 'no_such_option' };
    if (kind !== 'choice' && s.ask.kind !== 'approval') return { status: 'failed', via: 'none', error: 'not_an_approval' };
    if (s.holds.has(s.ask.id)) {
      const askId = s.ask.id;
      const out = renderHookOutput(s, s.ask, kind, label);
      pushMessage(s, 'user', kind === 'choice' ? label : `(${kind === 'approve' ? 'approved' : 'denied'} from the watch)`);
      s.ask = null;
      releaseHold(s, out, askId);
      setState(s, 'working');
      progress(s);
      return { status: 'delivered', via: 'native' };
    }
    if (s.sim) {
      pushMessage(s, 'user', kind === 'choice' ? label : `(${kind === 'approve' ? 'approved' : 'denied'} from the watch)`);
      s.ask = null;
      setState(s, 'working');
      progress(s);
      return { status: 'delivered', via: 'native' };
    }
    return { status: 'failed', via: 'none', error: 'answer on phone or at the desk' };
  }
  if (kind === 'text') {
    const text = String(cmd.text || '').trim();
    if (!text) return { status: 'failed', via: 'none', error: 'empty_text' };
    if (cmd.ask_id && (!s.ask || cmd.ask_id !== s.ask.id)) return { status: 'expired', via: 'none', error: 'ask_changed' };
    if (s.sim) {
      pushMessage(s, 'user', text);
      s.ask = null;
      setState(s, 'working');
      progress(s);
      return { status: 'delivered', via: 'native' };
    }
    if (canResume(s) && !s.queue.length) {
      if (!(await startResume(s, text, replyId))) return { status: 'failed', via: 'none', error: 'resume_failed' };
      return { status: 'delivered', via: 'resume' };
    }
    if (s.queue.length >= QUEUE_MAX) return { status: 'failed', via: 'none', error: 'queue_full' };
    s.queue.push({ reply_id: replyId, text, at: now(), ask_id: cmd.ask_id || null }); // ask_id re-checked at delivery
    return { status: 'queued', via: 'none' };
  }
  return { status: 'failed', via: 'none', error: 'unknown_kind' };
}

function routeControl(cmd) {
  if (cmd.op === 'away') {
    away = cmd.value !== false;
    if (!away) for (const s of sessions.values()) releaseHold(s, {});
    return { status: 'delivered', via: 'none' };
  }
  const s = sessions.get(cmd.session_id);
  if (!s) return { status: 'failed', via: 'none', error: 'no_such_session' };
  switch (cmd.op) {
    case 'snooze':
      s.snooze_until = now() + num(cmd.minutes, 30) * 60000;
      if (s.state === 'stalled') { s.last_progress_at = now(); setState(s, 'working'); }
      break;
    case 'ack':
      if (s.state === 'done' || s.state === 'error') { setState(s, 'idle'); if (s.ended && !s.sim) removeSession(s); }
      break;
    case 'stall_after':
      s.stall_after_s = Math.max(60, Math.min(7200, num(cmd.seconds, STALL_AFTER_S)));
      break;
    case 'never_stall':
      s.never_stall = cmd.value !== false;
      if (s.never_stall && s.state === 'stalled') { s.last_progress_at = now(); setState(s, 'working'); }
      break;
    default:
      return { status: 'failed', via: 'none', error: 'unknown_op' };
  }
  return { status: 'delivered', via: 'none' };
}

// Writes for one reply_id run one after another (a slow "queued" PUT cannot land after a later
// "expired"), and a result never goes back from delivered/failed/expired to queued.
const TERMINAL = new Set(['delivered', 'failed', 'expired']);
const finalResults = new Set(); // reply_ids with a terminal result
const resultWrites = new Map(); // reply_id -> tail of its write chain
function writeResult(replyId, sessionId, r) {
  results.set(replyId, now());
  const p = (resultWrites.get(replyId) || Promise.resolve()).catch(() => {}).then(() => {
    if (!TERMINAL.has(r.status) && finalResults.has(replyId)) return;
    if (TERMINAL.has(r.status)) finalResults.add(replyId);
    return db.put(`results/${replyId}`, { type: 'reply_result', reply_id: replyId, session_id: sessionId || null, status: r.status, via: r.via, error: r.error || null, at: iso() });
  });
  resultWrites.set(replyId, p);
  p.catch(() => {}).then(() => { if (resultWrites.get(replyId) === p) resultWrites.delete(replyId); });
  return p;
}

// A failed RTDB call (result lookup, result write, inbox delete) is retried with backoff while the
// claim stays held; a reply already routed is never routed again, and once its result is written
// only the inbox deletion is retried.
const INBOX_RETRIES = 5; // 1 + 2 + 4 + 8 s
async function handleInbox(key, cmd, attempt = 0, routed = null, written = false) {
  if (!cmd || typeof cmd !== 'object') return;
  const replyId = String(cmd.reply_id || key).replace(/[.$#[\]/]/g, '_');
  const claim = `r:${replyId}`;
  if (!attempt && (inFlight.has(key) || inFlight.has(claim))) return;
  inFlight.add(key);
  inFlight.add(claim);
  let r = routed;
  let retry = false;
  try {
    // Idempotency across restarts: a result already persisted for this reply_id means it was handled.
    if (!r && !results.has(replyId) && await db.get(`results/${replyId}`)) {
      results.set(replyId, now());
      log(`inbox ${key}: reply ${replyId} already handled`);
    }
    if (!r && !results.has(replyId)) {
      const age = cmd.sent_at ? (now() - Date.parse(cmd.sent_at)) / 1000 : 0;
      if (age > CMD_MAX_AGE_S) r = { status: 'expired', via: 'none', error: 'too_old' };
      else if (cmd.type === 'reply') r = await routeReply(cmd, replyId);
      else if (cmd.type === 'control') r = routeControl(cmd);
      else r = { status: 'failed', via: 'none', error: 'unknown_type' };
      log(`inbox ${key}: ${cmd.type}/${cmd.kind || cmd.op} ${cmd.session_id || ''} -> ${r.status} via ${r.via}${r.error ? ` (${r.error})` : ''}`);
    }
    if (r && !written) {
      await writeResult(replyId, cmd.session_id, r);
      written = true;
      publish();
    }
    await db.del(`inbox/${key}`);
  } catch (e) {
    retry = attempt + 1 < INBOX_RETRIES;
    log(`inbox ${key} failed (attempt ${attempt + 1}): ${e.message}${retry ? '' : '; left for the next stream connect'}`);
  } finally {
    if (retry) setTimeout(() => handleInbox(key, cmd, attempt + 1, r, written), 1000 * 2 ** attempt);
    else { inFlight.delete(key); inFlight.delete(claim); }
  }
}

function onInboxEvent(type, ev) {
  if (!ev || ev.data == null) return;
  if (ev.path === '/') {
    if (typeof ev.data === 'object') for (const [k, v] of Object.entries(ev.data)) if (v) handleInbox(k, v);
    return;
  }
  const key = ev.path.split('/').filter(Boolean)[0];
  if (!key) return;
  if (ev.path.split('/').filter(Boolean).length === 1 && type === 'put') { handleInbox(key, ev.data); return; }
  // partial write under an entry: re-read the whole entry
  db.get(`inbox/${key}`).then((v) => v && handleInbox(key, v)).catch(() => {});
}

// ---------- ticks: P2 transcript, P3 process tree, stall, TTLs ----------

let tickN = 0;
async function tick() {
  tickN++;
  const t = now();
  let changed = false;
  const before = new Map([...sessions.values()].map((s) => [s.id, s.state]));

  for (const s of sessions.values()) {
    // P2: transcript growth
    if (s.transcript && !s.sim) {
      try {
        const st = fs.statSync(s.transcript);
        const sig = `${st.size}:${st.mtimeMs}`;
        if (s.tstat && s.tstat !== sig && ACTIVE.has(s.state)) progress(s);
        s.tstat = sig;
      } catch { /* not created yet */ }
    }
    // Antigravity suspected approval (§3.5)
    if (s.harness === 'antigravity' && s.state === 'working' && s.phase === 'tool' && s.tool &&
        /run|command|shell|exec|terminal/i.test(s.tool.name || '') && t - s.tool.at > SUSPECT_S * 1000 &&
        t - s.last_progress_at > SUSPECT_S * 1000) {
      s.ask = { id: newAskId(), kind: 'suspected_approval', text: `May be waiting for approval: ${s.tool.name}`, options: [], held: false };
      setState(s, 'needs_input');
    }
    // D15 stall
    const limit = (s.stall_after_s || STALL_AFTER_S) * 1000;
    if (s.state === 'working' && !s.never_stall && !(s.snooze_until > t) && t - s.last_progress_at > limit) setState(s, 'stalled');
    // long-run tag (informational)
    const long = s.state === 'working' && t - s.state_since > LONG_RUN_S * 1000;
    if (long !== s.flags.long) { s.flags.long = long; changed = true; }
    // done/error TTL, idle removal
    if ((s.state === 'done' || s.state === 'error') && t - s.state_since > DONE_TTL_S * 1000) setState(s, 'idle');
    // (kept while a queued reply or a resume is pending, so the reply gets its result)
    if (s.state === 'idle' && !s.sim && !s.queue.length && !s.resuming && (s.ended || t - s.state_since > IDLE_REMOVE_S * 1000)) { removeSession(s); changed = true; continue; }
    // queued texts that can no longer be delivered: too old; a resume that never reported within
    // RESUME_WAIT_S (no competitor is launched); an answer to an ask that is no longer the open one
    const unconfirmed = s.resuming && !s.resume_seen && t - s.resuming > RESUME_WAIT_S * 1000;
    s.queue = s.queue.filter((q) => {
      let r = null;
      if (t - q.at > CMD_MAX_AGE_S * 1000) r = { status: 'expired', via: 'none', error: 'no_delivery_path' };
      else if (unconfirmed) r = { status: 'failed', via: 'none', error: 'resume_unconfirmed' };
      else if (q.ask_id && (!s.ask || s.ask.id !== q.ask_id)) r = { status: 'expired', via: 'none', error: 'ask_changed' };
      if (r) writeResult(q.reply_id, s.id, r).catch(() => {});
      return !r;
    });
    // deliver the oldest queued text once the harness process has gone (R3); one resume at a time
    if (s.queue.length && canResume(s) && s.state !== 'working') {
      const q = s.queue.shift();
      changed = true;
      startResume(s, q.text, q.reply_id)
        .then((ok) => writeResult(q.reply_id, s.id, ok ? { status: 'delivered', via: 'resume' } : { status: 'failed', via: 'none', error: 'resume_failed' }))
        .then(publish).catch(() => {});
    }
  }

  // P3 + process exit, every SAMPLE_EVERY ticks, only if some session needs it.
  // Finished sessions are watched too until their process exits: harnesses without a
  // SessionEnd hook (antigravity) only become resumable (R3) that way.
  const watched = [...sessions.values()].filter((s) => s.pid && (ACTIVE.has(s.state) || !s.ended));
  if (tickN % SAMPLE_EVERY === 0 && watched.length) {
    const snap = await procs.snapshot(8000);
    if (snap) {
      for (const s of watched) {
        if (!snap.has(s.pid)) {
          if (!ACTIVE.has(s.state)) { s.ended = true; changed = true; continue; }
          if (!s.pid_gone_at) s.pid_gone_at = t;
          if (t - s.pid_gone_at >= EXIT_GRACE_S * 1000) {
            const ad = adapters.get(s.harness);
            const why = ad && ad.onExit(s);
            releaseHold(s, {});
            s.ask = null;
            s.ended = true;
            s.last_error = why ? clip(`process_exited: ${why}`, 500) : 'process_exited';
            setState(s, 'error');
          }
          continue;
        }
        s.pid_gone_at = null;
        if (!ACTIVE.has(s.state)) continue;
        if (s.phase !== 'tool' && s.phase !== 'subagent' && s.state !== 'stalled') { s.cpu = { prev: new Map(), win: [] }; continue; }
        let delta = 0;
        const next = new Map();
        for (const p of procs.descendants(snap, s.pid)) {
          next.set(p.pid, p.cpu);
          const prev = s.cpu.prev.get(p.pid);
          delta += prev === undefined ? (s.cpu.primed ? p.cpu : 0) : Math.max(0, p.cpu - prev);
        }
        s.cpu.prev = next;
        s.cpu.primed = true;
        s.cpu.win.push({ t, d: delta });
        s.cpu.win = s.cpu.win.filter((w) => t - w.t <= 60000);
        const sum = s.cpu.win.reduce((a, w) => a + w.d, 0);
        if (sum >= CPU_FLOOR_S && delta > 0) progress(s);
      }
    }
  }

  // prune results
  for (const [id, at] of results) {
    if (t - at > RESULT_TTL_S * 1000) { results.delete(id); finalResults.delete(id); db.del(`results/${id}`).catch(() => {}); }
  }

  for (const s of sessions.values()) if (before.get(s.id) !== s.state) changed = true;
  if (before.size !== sessions.size) changed = true;
  if (changed) publish();
}

// ---------- HTTP ----------

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { b += d; if (b.length > 5e6) req.destroy(); });
    req.on('end', () => resolve(b));
    req.on('error', reject);
  });
}

function fullView(s) {
  const { holds, cpu, ...rest } = s;
  return { ...rest, held: holds.size > 0, held_asks: [...holds.keys()],state_since: iso(s.state_since), last_event_at: iso(s.last_event_at), last_progress_at: iso(s.last_progress_at), reply_caps: replyCaps(s) };
}

function simSession(spec) {
  const harness = spec.harness || 'codex';
  const s = newSession(harness, spec.native_id || Math.random().toString(16).slice(2, 10), spec.cwd);
  const t = now();
  s.sim = true;
  s.never_stall = true;
  s.state = spec.state || 'idle';
  s.state_since = t - (spec.state_age_s || 0) * 1000;
  s.last_event_at = t - (spec.event_age_s ?? spec.state_age_s ?? 0) * 1000;
  s.last_progress_at = t - (spec.progress_age_s ?? spec.state_age_s ?? 0) * 1000;
  s.phase = spec.phase || null;
  if (spec.title) s.title = `${s.label} · ${clip(spec.title, 40)}`;
  if (spec.ask) s.ask = { id: newAskId(), kind: spec.ask.kind || 'approval', text: spec.ask.text, options: spec.ask.options || ['approve', 'deny'], held: true };
  s.last_error = spec.last_error || null;
  const base = t - (spec.messages || []).length * 60000 - (spec.state_age_s || 0) * 1000;
  s.messages = (spec.messages || []).slice(-20).map((m, i) => ({ role: m.role, text: clip(m.text, 500), at: iso(base + i * 60000) }));
  const lastAgent = [...s.messages].reverse().find((m) => m.role === 'agent');
  s.last_message = lastAgent ? lastAgent.text : null;
  return s;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.headers.authorization !== `Bearer ${cfg.token}`) return send(res, 401, { error: 'unauthorized' });
    const url = new URL(req.url, 'http://127.0.0.1');
    const parts = url.pathname.split('/').filter(Boolean);
    if (req.method === 'POST' && parts[0] === 'v1' && parts[1] === 'hook' && parts[2]) {
      const harness = parts[2];
      if (!['claude', 'codex', 'antigravity'].includes(harness)) return send(res, 404, { error: 'unknown harness' });
      const body = await readBody(req);
      let raw = {};
      try { raw = body ? JSON.parse(body) : {}; } catch { return send(res, 200, {}); }
      const out = await onHook(harness, raw, req.headers['x-aw-pid'], res);
      return send(res, 200, out);
    }
    if (req.method === 'GET' && url.pathname === '/v1/sessions') {
      return send(res, 200, { away, sessions: [...sessions.values()].map(fullView) });
    }
    if (req.method === 'PATCH' && parts[0] === 'v1' && parts[1] === 'sessions' && parts[2]) {
      const s = sessions.get(decodeURIComponent(parts[2]));
      if (!s) return send(res, 404, { error: 'no such session' });
      const b = JSON.parse((await readBody(req)) || '{}');
      if (b.snooze_minutes) routeControl({ op: 'snooze', session_id: s.id, minutes: b.snooze_minutes });
      if (b.never_stall !== undefined) routeControl({ op: 'never_stall', session_id: s.id, value: b.never_stall });
      if (b.stall_after_s) routeControl({ op: 'stall_after', session_id: s.id, seconds: b.stall_after_s });
      if (b.ack) routeControl({ op: 'ack', session_id: s.id });
      if (b.label) s.label = clip(b.label, 12);
      publish();
      return send(res, 200, sessions.has(s.id) ? fullView(s) : { removed: true });
    }
    if (url.pathname === '/v1/sim/sessions' && (req.method === 'PUT' || req.method === 'DELETE')) {
      for (const s of [...sessions.values()]) if (s.sim) removeSession(s);
      if (req.method === 'PUT') {
        const b = JSON.parse((await readBody(req)) || '{}');
        for (const spec of b.sessions || []) { const s = simSession(spec); sessions.set(s.id, s); }
      }
      log(`sim sessions ${req.method === 'PUT' ? 'loaded' : 'cleared'}`);
      publish();
      return send(res, 200, { ok: true, sessions: sessions.size });
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    log(`http error: ${e.stack || e.message}`);
    if (!res.headersSent) send(res, 500, { error: e.message });
  }
});

// ---------- start / stop ----------

async function main() {
  try { await db.del('detail'); } catch (e) { log(`cannot reach RTDB at ${cfg.db}: ${e.message}`); }
  await heartbeat();
  publish();
  procs.snapshot(20000).then((p) => log(p ? `process sampler ready (${p.size} processes)` : 'process sampler unavailable: liveness blind'));
  setInterval(heartbeat, 5 * 60 * 1000);
  setInterval(() => tick().catch((e) => log(`tick error: ${e.message}`)), TICK_MS);
  const stopStream = db.stream('inbox', onInboxEvent, log);
  server.on('error', (e) => { log(`cannot listen on 127.0.0.1:${PORT}: ${e.message}`); process.exit(1); });
  server.listen(PORT, '127.0.0.1', () => log(`relay on 127.0.0.1:${PORT}  stall_after_s=${STALL_AFTER_S} hold_s=${HOLD_S} db=${cfg.db} ns=${cfg.ns}`));

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    log('shutting down');
    stopStream();
    for (const s of sessions.values()) releaseHold(s, {});
    procs.stop();
    try { await db.put('alive_at', 0); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGBREAK', shutdown);
}

main();
