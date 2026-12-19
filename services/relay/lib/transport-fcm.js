'use strict';
// FCM HTTP v1 sender (technical-spec 1.1 item 3, 4.4). No dependencies: the OAuth access token comes
// from a self-signed service-account JWT (RS256 via node:crypto), exchanged at the token endpoint and
// cached until shortly before it expires.
const crypto = require('crypto');

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URI = 'https://oauth2.googleapis.com/token';
const FCM_BASE = 'https://fcm.googleapis.com';
const GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

// https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode
const RETRYABLE = new Set(['UNAVAILABLE', 'INTERNAL', 'QUOTA_EXCEEDED']);

const b64url = (x) => Buffer.from(x).toString('base64url');

/** FcmError.errorCode from an HTTP v1 error body, else the google.rpc status. */
function errorCode(text) {
  try {
    const err = JSON.parse(text).error || {};
    const d = (err.details || []).find((x) => x && x.errorCode);
    return (d && d.errorCode) || err.status || null;
  } catch {
    return null;
  }
}

function check(sa) {
  for (const k of ['client_email', 'private_key', 'project_id']) {
    if (!sa || typeof sa[k] !== 'string' || !sa[k]) throw new Error(`service account: missing ${k}`);
  }
  return sa;
}

/** Signed JWT assertion for the OAuth 2.0 JWT-bearer grant (RFC 7523). */
function jwt(sa, nowS = Math.floor(Date.now() / 1000)) {
  const header = { alg: 'RS256', typ: 'JWT' };
  if (sa.private_key_id) header.kid = sa.private_key_id;
  const claims = { iss: sa.client_email, scope: SCOPE, aud: sa.token_uri || TOKEN_URI, iat: nowS, exp: nowS + 3600 };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(input), sa.private_key).toString('base64url');
  return `${input}.${sig}`;
}

/** The token request as plain data, so it can be checked without the network. */
function tokenRequest(sa, nowS) {
  return {
    url: sa.token_uri || TOKEN_URI,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: GRANT, assertion: jwt(sa, nowS) }).toString(),
  };
}

/** HTTP v1 message body. m = { token, data: {string: string}, high, ttlS, collapse? } */
function messageBody(m) {
  const android = { priority: m.high ? 'HIGH' : 'NORMAL', ttl: `${m.ttlS}s` };
  if (m.collapse) android.collapse_key = m.collapse;
  return { message: { token: m.token, data: m.data, android } };
}

function sender(sa, opts = {}) {
  check(sa);
  const fcmBase = (opts.fcmBase || FCM_BASE).replace(/\/+$/, '');
  let token = null;
  let expAt = 0;
  let inflight = null;

  async function accessToken() {
    if (token && Date.now() < expAt - 60000) return token;
    if (!inflight) {
      inflight = (async () => {
        const r = tokenRequest(sa);
        const res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body, signal: AbortSignal.timeout(10000) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.access_token) {
          const e = new Error(`OAuth ${res.status} ${j.error || ''} ${j.error_description || ''}`.trim());
          e.status = res.status;
          e.retryable = res.status === 429 || res.status >= 500;
          throw e;
        }
        token = j.access_token;
        expAt = Date.now() + (Number(j.expires_in) || 3600) * 1000;
        return token;
      })().finally(() => { inflight = null; });
    }
    return inflight;
  }

  /**
   * Sends one message; resolves to the FCM message name. A 401 refreshes the access token and retries
   * once. Errors carry .status, .code (FCM error code), .unregistered, .retryable and .retryAfterS.
   */
  async function send(m, refreshed = false) {
    const t = await accessToken();
    const res = await fetch(`${fcmBase}/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(messageBody(m)),
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    if (res.status === 401 && !refreshed) { token = null; return send(m, true); }
    if (!res.ok) {
      const code = errorCode(text);
      const e = new Error(`FCM ${res.status}${code ? ` ${code}` : ''}: ${text.slice(0, 300)}`);
      e.status = res.status;
      e.code = code;
      e.unregistered = code === 'UNREGISTERED';
      e.retryable = res.status === 429 || res.status >= 500 || RETRYABLE.has(code);
      e.retryAfterS = Number(res.headers.get('retry-after')) || 0;
      throw e;
    }
    return JSON.parse(text).name;
  }

  return { projectId: sa.project_id, accessToken, send };
}

/** Reads a service-account key. Errors never quote the file content (a parser error would). */
function loadKey(file) {
  const fs = require('fs');
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    const err = new Error(e.code === 'ENOENT' ? `no service account at ${file}` : `cannot read ${file} (${e.code || 'error'})`);
    err.code = e.code;
    throw err;
  }
  let sa;
  try { sa = JSON.parse(raw); } catch { throw new Error(`service account ${file} is not valid JSON`); }
  return check(sa);
}

module.exports = { sender, jwt, tokenRequest, messageBody, errorCode, loadKey, SCOPE, TOKEN_URI, GRANT };
