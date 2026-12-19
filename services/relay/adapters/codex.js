'use strict';
// Codex CLI (verified against codex-cli 0.177.3, 2026-12-18).
// Hooks: tools/sandbox/.codex/hooks.json -> `node hook.js codex` (run under powershell.exe by Codex).
// Project hooks load only for a trusted project with trusted hooks; tools/sandbox/codex-aw.js
// supplies both per invocation (-c projects.<repo>.trust_level, --dangerously-bypass-hook-trust).
// Payloads: snake_case, `session_id` is a UUIDv7 (time-ordered, so the relay keys on the full id).
const fs = require('fs');
const path = require('path');

module.exports = ({ REPO, RELAY_DIR, inSandbox, onPath, summarizeInput, launch }) => {
  const errText = (e) => (e == null ? 'model request failed' : typeof e === 'string' ? e : JSON.stringify(e));

  function normalise(raw) {
    const name = raw.hook_event_name || '';
    switch (name) {
      case 'SessionStart': return [{ t: 'session_start', source: raw.source }];
      case 'UserPromptSubmit': return [{ t: 'prompt', text: raw.prompt }];
      case 'PreModelRequest': return [{ t: 'model_start' }];
      case 'PostModelRequest':
        if (raw.status === 'failed') return [{ t: 'error', error: errText(raw.error) }];
        return [{ t: 'model_end' }];
      case 'PreToolUse': return [{ t: 'tool_start', tool: raw.tool_name, input: raw.tool_input }];
      case 'PostToolUse': return [{ t: 'tool_end' }];
      // Fires only when Codex is about to ask (approval_policy on-request); in `codex exec` an
      // unanswered request is rejected, in the TUI the normal dialog follows.
      case 'PermissionRequest':
        return [{ t: 'ask', kind: 'approval', text: `${raw.tool_name}: ${summarizeInput(raw.tool_input)}`, options: ['approve', 'deny'], holdable: true, tool: raw.tool_name, input: raw.tool_input }];
      case 'SubagentStart': return [{ t: 'subagent_start' }];
      case 'Stop': return [{ t: 'turn_end', text: raw.last_assistant_message }];
      case 'Interrupt': return [{ t: 'interrupt' }];
      case 'SessionEnd': return [{ t: 'session_end', reason: raw.reason }];
      default: return [{ t: 'touch' }]; // SubagentStop, PreCompact, PostCompact
    }
  }

  // Codex rejects updatedInput/updatedPermissions/interrupt; behaviour + message only.
  // Only an explicit approve on an approval allows; any other answer denies.
  function holdOutput(ask, kind) {
    const allow = kind === 'approve' && ask && ask.kind === 'approval';
    const decision = allow ? { behavior: 'allow' } : { behavior: 'deny', message: 'Denied by the user from the watch.' };
    return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } };
  }

  // Same per-run trust as tools/sandbox/codex-aw.js, only for sessions in our sandbox (hooks we wrote).
  function trustFlags(cwd) {
    if (!inSandbox(cwd)) return [];
    return ['-c', `projects.${REPO.toLowerCase()}.trust_level="trusted"`, '--dangerously-bypass-hook-trust'];
  }

  function codexJs() {
    if (process.env.AW_CODEX_JS) return process.env.AW_CODEX_JS;
    const shim = onPath('codex.cmd') || onPath('codex');
    const js = shim && path.join(path.dirname(shim), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    return js && fs.existsSync(js) ? js : null;
  }

  // R3: `codex exec resume <id> <text>`; the resumed run's hooks bring it back to the relay.
  function resume(s, text, log) {
    const js = codexJs();
    if (!js) { log(`${s.id} resume failed: codex not found on PATH`); return Promise.resolve(false); }
    const args = [js, 'exec', 'resume', ...trustFlags(s.cwd)];
    // without -m, `exec resume` switches to the config default model (seen 2026-12-18)
    const model = process.env.AW_CODEX_MODEL || s.model;
    if (model) args.push('-m', model);
    args.push('--', s.native_id, text);
    // the sandbox hook commands find hook.js through AW_RELAY_DIR (Codex runs them in the session cwd)
    return launch(s, process.execPath, args, log, { ...process.env, AW_RELAY_DIR: RELAY_DIR });
  }

  return {
    nativeId: (raw) => raw.session_id || raw.thread_id || null,
    cwd: (raw) => raw.cwd || null,
    transcript: (raw) => raw.transcript_path || null,
    model: (raw) => raw.model || null,
    normalise,
    holdOutput,
    resume,
    onExit: () => null,
    codexJs, // also used by tools/sandbox/codex-aw.js
    trustFlags,
  };
};
