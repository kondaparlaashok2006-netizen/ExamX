import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticate } from './auth.js';
import { openDb } from './db.js';
import { sweepExpired } from './exams.js';
import { json, readJsonBody, Router } from './http.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAssistantRoutes } from './routes/assistant.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerFacultyRoutes } from './routes/faculty.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerStudentRoutes } from './routes/student.js';
import { serveStatic } from './static.js';
import { HttpError } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
};

function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return; // same-origin navigations and non-browser clients
  let parsed;
  try { parsed = new URL(origin); } catch { throw new HttpError(403, 'BAD_ORIGIN', 'Request blocked.'); }
  if (parsed.host !== req.headers.host) throw new HttpError(403, 'BAD_ORIGIN', 'Cross-site requests are not allowed.');
}

async function handleApi(req, res, url, { router, db, now, quiet }) {
  try {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (method !== 'GET') checkOrigin(req);

    const nowMs = now();
    res.setHeader('X-Server-Time', String(nowMs));
    sweepExpired(db, nowMs);

    const ctx = {
      req, res, method,
      pathname: url.pathname,
      query: url.searchParams,
      params: {},
      body: null,
      user: null,
      ip: req.socket.remoteAddress || 'unknown',
      now: nowMs,
      db,
    };

    const match = router.match(method, url.pathname);
    if (!match) throw new HttpError(404, 'NOT_FOUND', 'Endpoint not found.');
    ctx.params = match.params;
    if (method !== 'GET') {
      const upload = url.pathname.includes('/import') || url.pathname.includes('/diagram/');
      ctx.body = await readJsonBody(req, upload ? 12 * 1024 * 1024 : 1024 * 1024);
    }
    ctx.user = authenticate(db, req, nowMs);

    for (const handler of match.handlers) await handler(ctx);
    if (!res.writableEnded) json(res, 200, { ok: true });
  } catch (err) {
    if (res.headersSent || res.writableEnded) {
      try { res.end(); } catch { /* ignore */ }
      return;
    }
    if (err instanceof HttpError) {
      json(res, err.status, { error: err.code, message: err.message, ...err.extra });
    } else {
      if (!quiet) console.error('[examx] Unhandled error:', err);
      json(res, 500, { error: 'INTERNAL_ERROR', message: 'Something went wrong on the server. Please try again.' });
    }
  }
}

/**
 * Build the ExamX application. `now` is injectable so tests can drive the clock
 * deterministically; production uses the real wall clock.
 *
 * Database: `databaseUrl` (or a `postgres://` dbPath) connects to a managed
 * PostgreSQL service; otherwise `dbPath` is a local embedded-PostgreSQL (PGlite)
 * data directory. See src/db.js.
 */
export function createApp({
  dbPath,
  databaseUrl,
  now = () => Date.now(),
  publicDir = PUBLIC_DIR,
  quiet = false,
} = {}) {
  const db = openDb(dbPath, { url: databaseUrl });
  const router = new Router();
  const deps = { db, now };
  registerAuthRoutes(router, deps);
  registerAdminRoutes(router, deps);
  registerFacultyRoutes(router, deps);
  registerStudentRoutes(router, deps);
  registerReportRoutes(router, deps);
  registerAssistantRoutes(router, deps);

  /**
   * The request handler shared by the local HTTP server below and by the
   * Vercel serverless entry (api/index.js): one function for API + static files.
   */
  const handler = (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    res.setHeader('X-Server-Time', String(now()));

    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      handleApi(req, res, url, { router, db, now, quiet });
      return;
    }
    serveStatic(req, res, publicDir, url.pathname);
  };

  const server = http.createServer(handler);

  return {
    server,
    handler,
    db,
    router,
    /** Start listening on an ephemeral port (used by tests). */
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      try { db.close(); } catch { /* already closed */ }
    },
  };
}
