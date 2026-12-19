'use strict';
// Minimal Firebase RTDB REST client: PUT/PATCH/DELETE/GET plus an SSE stream.
const http = require('http');
const https = require('https');

function make(cfg) {
  const base = cfg.db.replace(/\/+$/, '');
  const url = (path) => `${base}/aw/${cfg.secret}/${path}.json?ns=${encodeURIComponent(cfg.ns)}`;

  async function req(method, path, body) {
    const res = await fetch(url(path), {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`RTDB ${method} ${path}: ${res.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }

  // Streams `path`; onEvent(type, {path, data}) for put/patch. Reconnects with backoff.
  function stream(path, onEvent, log) {
    let delay = 1000;
    let stopped = false;
    let cur = null;
    const connect = () => {
      if (stopped) return;
      const u = new URL(url(path));
      const mod = u.protocol === 'https:' ? https : http;
      cur = mod.get(u, { headers: { Accept: 'text/event-stream' } }, (res) => {
        if (res.statusCode === 307 && res.headers.location) {
          res.resume();
          return; // emulator/regional redirects are not expected for P0
        }
        if (res.statusCode !== 200) {
          log(`inbox stream HTTP ${res.statusCode}`);
          res.resume();
          return;
        }
        delay = 1000;
        log('inbox stream connected');
        res.setEncoding('utf8');
        let buf = '';
        res.on('data', (d) => {
          buf += d;
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            let ev = null;
            let data = '';
            for (const line of chunk.split('\n')) {
              if (line.startsWith('event:')) ev = line.slice(6).trim();
              else if (line.startsWith('data:')) data += line.slice(5).trim();
            }
            if (ev === 'put' || ev === 'patch') {
              try { onEvent(ev, JSON.parse(data)); } catch (e) { log(`inbox event error: ${e.message}`); }
            } else if (ev === 'cancel' || ev === 'auth_revoked') {
              log(`inbox stream ${ev}`);
            }
          }
        });
      });
      cur.on('error', (e) => log(`inbox stream error: ${e.message}`));
      cur.on('close', () => {
        if (stopped) return;
        setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30000);
      });
    };
    connect();
    return () => { stopped = true; if (cur) cur.destroy(); };
  }

  return {
    put: (p, b) => req('PUT', p, b),
    patch: (p, b) => req('PATCH', p, b),
    del: (p) => req('DELETE', p),
    get: (p) => req('GET', p),
    stream,
  };
}

module.exports = { make };
