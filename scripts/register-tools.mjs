#!/usr/bin/env node
/**
 * Registers NewsLens tools with the napp-gateway.
 *
 * Usage:
 *   X_CLIENT_SECRET=... node scripts/register-tools.mjs sync           # dev gateway
 *   X_CLIENT_SECRET=... node scripts/register-tools.mjs sync --prod    # prod gateway
 *   X_CLIENT_SECRET=... node scripts/register-tools.mjs list
 *   X_CLIENT_SECRET=... node scripts/register-tools.mjs delete <name>
 *
 * The client secret is per-namespace, issued by Egor. Never commit it.
 */

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { TOOL_SCHEMAS } = require('../src/main/news-tools.js');

const NAMESPACE = 'newslens';
const DEV_BASE  = 'https://napp-gateway.napsterai.dev';
const PROD_BASE = 'https://napp-gateway.napster.ai';

const args = process.argv.slice(2);
const command = args[0];
const useProd = args.includes('--prod');
const BASE = useProd ? PROD_BASE : DEV_BASE;
const URL_BASE = `${BASE}/api/tools/${NAMESPACE}`;

const SECRET = process.env.X_CLIENT_SECRET;
if (!SECRET) {
  console.error('ERROR: set X_CLIENT_SECRET env var (per-namespace secret from Egor)');
  process.exit(1);
}
if (!command) {
  console.error('Usage: register-tools.mjs <sync|list|delete> [--prod] [name]');
  process.exit(1);
}

const headers = { 'Content-Type': 'application/json', 'X-Client-Secret': SECRET };

async function listTools() {
  const r = await fetch(URL_BASE, { headers });
  if (!r.ok) throw new Error(`list failed: ${r.status} ${await r.text()}`);
  return r.json();
}

async function upsertTool(tool) {
  const post = await fetch(URL_BASE, { method: 'POST', headers, body: JSON.stringify(tool) });
  if (post.status === 409) {
    const put = await fetch(`${URL_BASE}/${encodeURIComponent(tool.name)}`, { method: 'PUT', headers, body: JSON.stringify(tool) });
    if (!put.ok) throw new Error(`upsert PUT ${tool.name} failed: ${put.status} ${await put.text()}`);
    return 'updated';
  }
  if (!post.ok) throw new Error(`upsert POST ${tool.name} failed: ${post.status} ${await post.text()}`);
  return 'created';
}

async function deleteTool(name) {
  const r = await fetch(`${URL_BASE}/${encodeURIComponent(name)}`, { method: 'DELETE', headers });
  if (!r.ok) throw new Error(`delete failed: ${r.status} ${await r.text()}`);
  return true;
}

(async () => {
  console.log(`[register-tools] target: ${BASE}`);
  if (command === 'list') {
    console.log(JSON.stringify(await listTools(), null, 2));
    return;
  }
  if (command === 'sync') {
    for (const t of TOOL_SCHEMAS) {
      const verb = await upsertTool(t);
      console.log(`  ${verb}: ${t.name}`);
    }
    console.log(`[register-tools] synced ${TOOL_SCHEMAS.length} tools`);
    return;
  }
  if (command === 'delete') {
    const name = args[1];
    if (!name) { console.error('delete requires <name>'); process.exit(1); }
    await deleteTool(name);
    console.log(`[register-tools] deleted ${name}`);
    return;
  }
  console.error(`Unknown command: ${command}`);
  process.exit(1);
})().catch((e) => {
  console.error('[register-tools] FAILED:', e.message);
  process.exit(1);
});
