/**
 * Vercel serverless entry point.
 *
 * On Vercel, `vercel.json` routes every request (API calls, pages and static
 * files) to this single Node function, with the original path restored by the
 * route's `request.path` transform. The function forwards each request to the
 * exact same handler that `server.js` serves locally, so the app behaves
 * identically in both places: same routing, cookies, security headers, SPA
 * fallback and static assets (public/ is bundled into the function).
 *
 * The app — and with it the PostgreSQL connection — is created once per
 * function instance and reused across warm invocations.
 *
 * Vercel has no persistent local disk, so DATABASE_URL must point at a managed
 * PostgreSQL database (for example Neon or Supabase). Without it the handler
 * answers with a clear configuration error instead of falling back to a
 * throwaway embedded database.
 */
import { createApp } from '../src/app.js';

let booted = null;

function boot() {
  if (booted) return booted;

  const databaseUrl = process.env.DATABASE_URL || undefined;
  if (!databaseUrl && process.env.VERCEL) {
    console.error(
      '[examx] DATABASE_URL is not set. Connect a PostgreSQL database to this Vercel project '
      + '(for example Neon via the Vercel Marketplace) and set DATABASE_URL, then redeploy.',
    );
    booted = { error: 'ExamX is not connected to a database yet. Set DATABASE_URL to a managed PostgreSQL connection string and redeploy.' };
    return booted;
  }

  try {
    booted = { app: createApp({ dbPath: process.env.EXAMX_DB || undefined, databaseUrl }) };
  } catch (err) {
    console.error('[examx] Failed to start:', err);
    booted = { error: 'ExamX could not connect to its database. Check DATABASE_URL and try again.' };
  }
  return booted;
}

export default function handler(req, res) {
  const state = boot();
  if (!state.app) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'SERVICE_UNAVAILABLE', message: state.error }));
    return;
  }
  state.app.handler(req, res);
}
