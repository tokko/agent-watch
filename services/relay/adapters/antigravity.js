'use strict';
// Antigravity CLI `agy` (verified against agy 1.6.0, 2026-12-18).
// Hooks: workspace file tools/sandbox/.agents/hooks.json -> `node hook.js antigravity` (run under
// cmd.exe; loaded by the CLI without a trust step). Payloads: camelCase; tool calls arrive as
// `toolCall: { id, name, args }`. There is no SessionEnd and no PermissionRequest event:
//  - approvals: a PreToolUse hook may answer `auto_approve` / `deny`, so the relay holds PreToolUse
//    for gated tools while away (it fires for every call, also ones the policy would allow);
//  - reply text: no hook field carries it; the transcript (`transcriptPath`, JSONL steps) has
//    `type: "PLANNER_RESPONSE"` lines whose `content` is the model's text;
//  - process exit: found by the relay's PID sampler (agy.exe is the hook shim's grandparent).
const fs = require('fs');
const path = require('path');

const GATED = /^run_command$/; // tools whose PreToolUse is held for a watch decision while away (hook.js: same list)

module.exports = ({ onPath, summarizeInput, launch }) => {
  // Last `max` bytes of the transcript as parsed JSONL steps (partial first line dropped).
  function tailSteps(file, max = 256 * 1024) {
    if (!file) return [];
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - max);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString('utf8').split('\n');
      if (start > 0) lines.shift();
      const out = [];
      for (const l of lines) { if (l.trim()) try { out.push(JSON.parse(l)); } catch { /* partial line */ } }
      return out;
    } catch {
      return [];
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }

  // Model text of the current turn: the newest PLANNER_RESPONSE content after the latest USER_INPUT.
  function replyText(file) {
    const steps = tailSteps(file);
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i];
      if (st.type === 'USER_INPUT') break;
      if (st.type === 'PLANNER_RESPONSE' && typeof st.content === 'string' && st.content.trim()) return st.content.trim();
    }
    return null;
  }

  // `lastUserInput` rides on every hook; it is a new prompt only when it changes (tech-spec 4.6).
  const lastInput = new Map(); // conversation id -> last lastUserInput seen

  function normalise(raw) {
    const name = raw.hookEventName || '';
    const call = raw.toolCall || {};
    switch (name) {
      case 'SessionStart': return [{ t: 'session_start' }];
      case 'PreInvocation': {
        const id = raw.conversationId;
        const sub = raw.rootConversationId && raw.rootConversationId !== id; // subagent input is not a user prompt
        const fresh = !sub && raw.lastUserInput && raw.lastUserInput !== lastInput.get(id);
        if (fresh) lastInput.set(id, raw.lastUserInput);
        return fresh ? [{ t: 'prompt', text: raw.lastUserInput }, { t: 'model_start' }] : [{ t: 'model_start' }];
      }
      case 'PostInvocation': return [{ t: 'model_end' }];
      case 'PreToolUse': {
        const evs = [{ t: 'tool_start', tool: call.name, input: call.args }];
        // `gate`: the relay only raises this ask (and holds) while away.
        if (GATED.test(call.name || '')) evs.push({ t: 'ask', kind: 'approval', text: `${call.name}: ${summarizeInput(call.args)}`, options: ['approve', 'deny'], holdable: true, gate: true, tool: call.name, input: call.args });
        return evs;
      }
      case 'PostToolUse': return [{ t: 'tool_end' }];
      case 'Stop':
        if (raw.error) return [{ t: 'error', error: typeof raw.error === 'string' ? raw.error : JSON.stringify(raw.error), text: replyText(raw.transcriptPath) }];
        if (/interrupt|cancel|abort/i.test(raw.terminationReason || '')) return [{ t: 'interrupt' }];
        return [{ t: 'turn_end', text: replyText(raw.transcriptPath), bg: raw.fullyIdle === false }];
      default: return [{ t: 'touch' }];
    }
  }

  // PreToolUse decisions: auto_approve = approve where the policy would prompt (headless: instead
  // of the soft-deny); deny = hard block. `{}` (hold released) = normal policy.
  // Only an explicit approve on an approval approves; any other answer denies.
  function holdOutput(ask, kind) {
    if (kind === 'approve' && ask && ask.kind === 'approval') return { decision: 'auto_approve', reason: 'Approved by the user from the watch.' };
    return { decision: 'deny', reason: 'Denied by the user from the watch.' };
  }

  function agyExe() {
    return process.env.AW_AGY_EXE || onPath('agy.exe') || onPath('agy') ||
      (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null);
  }

  // R3: `agy -p <text> --conversation <id>`. Headless: gated tools come back to the watch as holds;
  // anything else needing permission is soft-denied by agy.
  function resume(s, text, log) {
    const exe = agyExe();
    if (!exe || !fs.existsSync(exe)) { log(`${s.id} resume failed: agy not found`); return Promise.resolve(false); }
    const args = ['--conversation', s.native_id];
    const model = process.env.AW_AGY_MODEL || s.model;
    if (model) args.push('--model', model);
    args.push('-p', text);
    return launch(s, exe, args, log);
  }

  // Process gone without Stop (killed, or a headless run that ended on a soft-denied tool):
  // the transcript's last failed step says why.
  function onExit(s) {
    const steps = tailSteps(s.transcript, 64 * 1024);
    const last = steps[steps.length - 1];
    if (last && last.status === 'ERROR' && last.error) return String(last.error).split('\n')[0];
    return null;
  }

  return {
    nativeId: (raw) => raw.rootConversationId || raw.conversationId || null,
    cwd: (raw) => raw.cwd || (Array.isArray(raw.workspacePaths) ? raw.workspacePaths[0] : null),
    transcript: (raw) => raw.transcriptPath || null,
    model: (raw) => raw.modelName || null,
    normalise,
    holdOutput,
    resume,
    onExit,
  };
};
