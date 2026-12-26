/**
 * Database worker. Runs PostgreSQL on its own thread so the rest of the app can
 * keep using a small synchronous query API while the real driver is
 * asynchronous:
 *
 *   - `pg` (node-postgres) when a `postgres://` URL is configured — this is how
 *     ExamX talks to a managed cloud database (Neon, Supabase, RDS, Cloud SQL,
 *     Render, Railway, Fly, Azure …). Configure with DATABASE_URL.
 *   - `@electric-sql/pglite` (PostgreSQL compiled to WebAssembly, stored in a
 *     local directory or in memory) when no URL is set — used for local
 *     development and the test suite.
 *
 * The main thread talks to this worker over a MessagePort and waits with
 * Atomics.wait (see db-bridge.js). Requests are strictly one at a time.
 *
 * Wire protocol: the main thread sends `{ port, signal }` once on parentPort,
 * then `{ op, sql, params }` messages on the port. This worker answers every
 * message — always — with `{ ok: true, result }` or `{ ok: false, error }`, and
 * bumps the shared counter afterwards so the main thread wakes up.
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';

// Tables without an `id` column: INSERTs into these do not get RETURNING id.
const NO_ID_TABLES = new Set(['sessions', 'exam_students']);
const INSERT_RE = /^\s*INSERT\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)/i;

/** Convert `?` placeholders into PostgreSQL `$1, $2 …` (skipping quoted text). */
export function translatePlaceholders(sql) {
  let out = '';
  let n = 0;
  let quote = null;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (sql[i + 1] === quote) { out += quote; i += 1; } else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch === '?') { n += 1; out += `$${n}`; continue; }
    out += ch;
  }
  return out;
}

/** True when this INSERT needs `RETURNING id` appended to report the new row id. */
function needsReturningId(sql) {
  const m = INSERT_RE.exec(sql);
  if (!m) return false;
  if (NO_ID_TABLES.has(m[1].toLowerCase())) return false;
  if (/\bRETURNING\b/i.test(sql)) return false;
  return true;
}

function normalizeValue(v) {
  if (typeof v === 'bigint') return Number(v);
  if (v && typeof v === 'object') {
    if (Array.isArray(v)) return v.map(normalizeValue);
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = normalizeValue(val);
    return out;
  }
  return v;
}

function serializeError(err) {
  return {
    message: err && err.message ? String(err.message) : String(err),
    code: err && err.code ? String(err.code) : undefined,
  };
}

const CONNECTION_ERROR_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH',
  '08000', '08001', '08003', '08004', '08006', '08007', '08P01', '57P01', '57P02', '57P03',
]);

function isConnectionError(err) {
  if (!err) return false;
  if (err.code && CONNECTION_ERROR_CODES.has(String(err.code))) return true;
  const msg = String(err.message || '');
  return /Connection terminated|connection timeout|Client has encountered a connection error|not queryable/i.test(msg);
}

/* ------------------------------------------------------------------ PGlite */

// The embedded engine is only used for local development and tests. Its
// package name is resolved at runtime so deploy bundlers (e.g. Vercel's file
// tracer) do not pull the multi-megabyte PGlite WASM package — nor sweep the
// project tree for its data files — into a cloud function that talks to
// managed PostgreSQL through `pg`.
const PGLITE_PACKAGE = process.env.EXAMX_PGLITE_PACKAGE || '@electric-sql/pglite';

let driver = null;
let inTx = false;

async function openPglite(dataDir) {
  const { PGlite } = await import(PGLITE_PACKAGE);
  const memory = !dataDir || dataDir === ':memory:';
  if (!memory) fs.mkdirSync(path.resolve(dataDir), { recursive: true });
  const pg = memory ? new PGlite() : new PGlite(path.resolve(dataDir));
  await pg.waitReady;
  let closed = false;
  return {
    kind: 'pglite',
    location: memory ? 'in-memory' : path.resolve(dataDir),
    async query(sql, params) {
      const res = await pg.query(sql, params);
      return { rows: res.rows || [], rowCount: res.affectedRows ?? 0 };
    },
    async exec(sql) {
      await pg.exec(sql);
    },
    async close() {
      if (closed) return;
      closed = true;
      await pg.close();
    },
  };
}

/* ---------------------------------------------------------------------- pg */

function pgClientConfig(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { throw new Error('DATABASE_URL is not a valid postgres:// URL.'); }
  const cfg = { connectionString: rawUrl, connectionTimeoutMillis: 20000 };
  const sslmode = (u.searchParams.get('sslmode') || '').toLowerCase();
  if (sslmode === 'verify-full' || sslmode === 'verify-ca') cfg.ssl = { rejectUnauthorized: true };
  else if (sslmode === 'require' || sslmode === 'prefer' || sslmode === 'no-verify' || sslmode === 'true' || sslmode === '1') cfg.ssl = { rejectUnauthorized: false };
  else if (sslmode === 'disable' || sslmode === 'false' || sslmode === '0') cfg.ssl = false;
  // Any other sslmode (including absent) is left to node-postgres' own URL handling.
  return cfg;
}

async function openPg(rawUrl) {
  const mod = await import('pg');
  const pg = mod.default || mod;
  const { Client, types } = pg;
  // int8 (COUNT(*)) and numeric arrive as strings by default — return numbers.
  types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
  types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

  const cfg = pgClientConfig(rawUrl);
  let host = 'postgres';
  try { host = new URL(rawUrl).host; } catch { /* handled in pgClientConfig */ }

  let client = null;

  async function drop() {
    const c = client;
    client = null;
    if (c) { try { await c.end(); } catch { /* already gone */ } }
  }

  async function connect() {
    if (client) return client;
    const c = new Client(cfg);
    c.on('error', () => { if (client === c) client = null; });
    await c.connect();
    client = c;
    return c;
  }

  async function query(sql, params) {
    let lastErr;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const c = await connect();
        return await c.query(sql, params);
      } catch (err) {
        lastErr = err;
        if (!isConnectionError(err)) throw err;
        await drop();
        if (inTx || attempt === 1) { if (inTx) inTx = false; throw err; }
        // One silent reconnect for a dropped idle connection (managed databases
        // close idle connections; the next request simply reconnects).
      }
    }
    throw lastErr;
  }

  // Connect now so bad credentials / unreachable hosts fail at startup, not on the first request.
  await connect();


  return {
    kind: 'postgres',
    location: host,
    async query(sql, params) {
      const res = await query(sql, params);
      return { rows: res.rows || [], rowCount: typeof res.rowCount === 'number' ? res.rowCount : 0 };
    },
    async exec(sql) {
      const text = String(sql).trim();
      const upper = text.toUpperCase();
      const opens = /^(BEGIN|START\s+TRANSACTION)\b/.test(upper);
      const closes = /^(COMMIT|END|ROLLBACK|ABORT)\b/.test(upper);
      if (opens) inTx = true;
      try {
        await query(text, undefined);
      } catch (err) {
        if (isConnectionError(err)) inTx = false;
        else if (closes) inTx = false;
        throw err;
      }
      if (closes) inTx = false;
    },
    async close() {
      await drop();
    },
  };
}

/* --------------------------------------------------------------- dispatch */

async function handle(req) {
  switch (req.op) {
    case 'get': {
      const res = await driver.query(translatePlaceholders(req.sql), req.params || []);
      return { row: normalizeValue(res.rows[0]) };
    }
    case 'all': {
      const res = await driver.query(translatePlaceholders(req.sql), req.params || []);
      return { rows: normalizeValue(res.rows) };
    }
    case 'run': {
      const base = req.sql.replace(/;\s*$/, '');
      const addReturning = needsReturningId(base);
      const sql = translatePlaceholders(addReturning ? `${base} RETURNING id` : base);
      const res = await driver.query(sql, req.params || []);
      if (addReturning) {
        const row = res.rows[0];
        return { changes: res.rows.length, lastInsertRowid: row ? row.id : null };
      }
      return { changes: res.rowCount ?? 0, lastInsertRowid: null };
    }
    case 'exec': {
      await driver.exec(req.sql);
      return {};
    }
    default:
      throw new Error(`Unknown database operation: ${req.op}`);
  }
}

parentPort.once('message', async ({ port, signal }) => {
  try { parentPort.unref(); } catch { /* ignore */ }
  const flag = new Int32Array(signal);
  const reply = (msg) => {
    port.postMessage(msg);
    Atomics.add(flag, 0, 1);
    Atomics.notify(flag, 0, 1);
  };

  try {
    driver = workerData.url ? await openPg(workerData.url) : await openPglite(workerData.dataDir);
  } catch (err) {
    reply({ ok: false, fatal: true, error: serializeError(err) });
    try { port.close(); } catch { /* ignore */ }
    return;
  }
  reply({ ok: true, info: { kind: driver.kind, location: driver.location } });

  port.on('message', async (req) => {
    if (req && req.op === 'close') {
      try { await driver.close(); } catch { /* ignore */ }
      reply({ ok: true, result: {} });
      try { port.close(); } catch { /* ignore */ }
      return;
    }
    let msg;
    try {
      msg = { ok: true, result: await handle(req) };
    } catch (err) {
      msg = { ok: false, error: serializeError(err) };
    }
    reply(msg);
  });
});
