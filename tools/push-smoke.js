#!/usr/bin/env node
'use strict';
// Sends one high-priority test alert to every device registered under RTDB devices/<name>.
// Uses the same config and sender as the relay: aw.local.json (db, ns, secret, fcm_service_account)
// and the service-account key (default %USERPROFILE%\.agentwatch\service-account.json).
// Run: node tools/push-smoke.js            (exit code 0 = FCM accepted every send)
const fs = require('fs');
const path = require('path');
const rtdb = require('../services/relay/lib/rtdb');
const fcm = require('../services/relay/lib/transport-fcm');
const { keyPath } = require('../services/relay/lib/transport');

async function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'aw.local.json'), 'utf8'));
  const sender = fcm.sender(fcm.loadKey(keyPath(cfg))); // errors never quote the key file
  await sender.accessToken();
  console.log(`OAuth ok (project ${sender.projectId}); db ${cfg.db}`);
  const db = rtdb.make(cfg);
  const devices = (await db.get('devices')) || {};
  const list = Object.entries(devices).filter(([, v]) => v && v.fcm_token);
  if (!list.length) throw new Error('no devices registered under devices/ (open the wear or phone app once)');
  // Devices drop pushes older than the snapshot they hold, so carry the current rev.
  const rev = String((await db.get('snapshot/rev')) || 0);
  let failed = 0;
  for (const [name, v] of list) {
    const data = {
      t: 'alert', rev, session_id: 'smoke:test', kind: 'done',
      title: 'Agent Watch push test', body: `Sent ${new Date().toLocaleTimeString()} to ${name}`,
    };
    try {
      const id = await sender.send({ token: v.fcm_token, data, high: true, ttlS: 3600 });
      console.log(`sent  ${name} (${v.kind}) -> ${id}`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${name} (${v.kind}): ${e.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(`push-smoke: ${e.message}`); process.exit(2); });
