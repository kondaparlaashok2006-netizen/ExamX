import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const dbPath = process.env.EXAMX_DB || path.join(__dirname, 'data', 'examx.db');

let app;
try {
  app = createApp({ dbPath });
} catch (err) {
  console.error(`ExamX could not start: ${err.message}`);
  process.exit(1);
}
const bootAdmin = app.db.bootAdmin;

app.server.listen(port, host, () => {
  const shownHost = host === '0.0.0.0' || host === '127.0.0.1' ? 'localhost' : host;
  console.log(`ExamX is running at http://${shownHost}:${port}`);
  console.log(`Database: ${dbPath}`);
  if (bootAdmin && bootAdmin.generatedPassword) {
    console.log('');
    console.log('First-run administrator account created — save these now, the password is shown only once:');
    console.log(`  Email:    ${bootAdmin.email}`);
    console.log(`  Password: ${bootAdmin.generatedPassword}`);
    console.log('  Forgot it later? Run:  npm run admin:reset');
    console.log('');
  } else if (bootAdmin) {
    console.log(`Administrator account created from your settings: ${bootAdmin.email}`);
  }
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
