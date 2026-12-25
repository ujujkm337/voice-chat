#!/usr/bin/env node
/**
 * Local dev server for the worker: runs dist/worker.js on Node with an
 * in-memory KV shim, so the whole flow (register → login → keys → /v1) can be
 * tested without touching Cloudflare.
 *
 *   node server/build.mjs && node server/dev-server.mjs
 *   PORT=8787 KV_JSON=/tmp/kv.json UPSTREAM_BASE_URL=... node server/dev-server.mjs
 */
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const port = Number(process.env.PORT || 8787);
const kvFile = process.env.KV_JSON || join(root, '.kv-dev.json');

const store = new Map();
if (existsSync(kvFile)) {
  try {
    for (const [key, value] of JSON.parse(readFileSync(kvFile, 'utf8'))) store.set(key, value);
  } catch {
    // ignore broken snapshot
  }
}
let persistTimer = null;
function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      writeFileSync(kvFile, JSON.stringify([...store.entries()]));
    } catch {
      // ignore
    }
  }, 50);
}

const KV = {
  async get(key) {
    return store.has(key) ? store.get(key) : null;
  },
  async put(key, value) {
    store.set(key, String(value));
    persist();
  },
  async delete(key) {
    store.delete(key);
    persist();
  },
  async list({ prefix = '' } = {}) {
    const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort().map((name) => ({ name }));
    return { keys, list_complete: true };
  },
};

const env = {
  KV,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  UPSTREAM_BASE_URL: process.env.UPSTREAM_BASE_URL || '',
  UPSTREAM_API_KEY: process.env.UPSTREAM_API_KEY || '',
  DEFAULT_RATE_LIMIT: process.env.DEFAULT_RATE_LIMIT || '60',
  DAILY_REQUEST_LIMIT: process.env.DAILY_REQUEST_LIMIT || '500',
};

const worker = (await import(pathToFileURL(join(root, 'dist', 'worker.js')).href)).default;

const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;

  const request = new Request(`http://${req.headers.host}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
  });

  const ctx = { waitUntil: (promise) => Promise.resolve(promise).catch(() => {}), passThroughOnException() {} };

  try {
    const response = await worker.fetch(request, env, ctx);
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    }
    res.end();
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { message: String(err && err.message), type: 'local_dev_error' } }));
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`worker dev server: http://localhost:${port} (mode: ${env.UPSTREAM_BASE_URL ? 'upstream-proxy' : env.GEMINI_API_KEY ? 'gemini-fallback (needs network)' : 'unconfigured'})`);
});
