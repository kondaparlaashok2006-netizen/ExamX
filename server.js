import { createApp } from './src/app.js';

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const databaseUrl = process.env.DATABASE_URL || undefined;
const dataDir = process.env.EXAMX_DB || undefined;

let app;
try {
  app = createApp({ dbPath: dataDir, databaseUrl });
} catch (err) {
  console.error(`ExamX could not start: ${err.message}`);
  process.exit(1);
}
const dbInfo = app.db.info || { kind: 'unknown', location: '' };

app.server.listen(port, host, () => {
  const shownHost = host === '0.0.0.0' || host === '127.0.0.1' ? 'localhost' : host;
  console.log(`ExamX is running at http://${shownHost}:${port}`);
  console.log(dbInfo.kind === 'postgres'
    ? `Database: PostgreSQL (managed) at ${dbInfo.location}`
    : `Database: embedded PostgreSQL for local use at ${dbInfo.location}`);
  console.log('Administrator sign-in: username "admin" (no password is preset — the first sign-in sets it).');
});

function shutdown() {
  app.server.close(() => {
    try { app.db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
