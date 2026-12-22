/**
 * Main-thread side of the database bridge: spawns db-worker.js and exposes a
 * synchronous API (`exec`, `get`, `all`, `run`) that mirrors the subset of the
 * old SQLite DatabaseSync interface the app was written against.
 *
 * Each call posts a request to the worker and blocks on Atomics.wait until the
 * worker bumps the shared counter (it always replies, even for errors).
 */
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

const CALL_TIMEOUT_MS = 30000;

export function createDbBridge(config) {
  const signal = new SharedArrayBuffer(4);
  const flag = new Int32Array(signal);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL('./db-worker.js', import.meta.url), { workerData: config });
  worker.unref();
  // Startup failures are reported through the port; an 'error' event only means
  // the worker crashed, which surfaces as a timeout below.
  worker.on('error', () => {});
  worker.postMessage({ port: port2, signal }, [port2]);

  let closed = false;
  let received = 0;

  function receive(expected, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const m = receiveMessageOnPort(port1);
      if (m) return m.message;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('The database did not respond in time.');
      if (Atomics.load(flag, 0) === expected) Atomics.wait(flag, 0, expected, Math.min(remaining, 250));
    }
  }

  function call(req) {
    if (closed) throw new Error('The database connection is closed.');
    port1.postMessage(req);
    const msg = receive(received, CALL_TIMEOUT_MS);
    received += 1;
    if (!msg.ok) {
      const err = new Error((msg.error && msg.error.message) || 'Database error.');
      if (msg.error && msg.error.code) err.code = msg.error.code;
      throw err;
    }
    return msg.result;
  }

  // Wait for the worker to open the database (and fail fast if it cannot).
  const ready = receive(0, CALL_TIMEOUT_MS);
  received = 1;
  if (!ready.ok) {
    closed = true;
    try { port1.close(); } catch { /* ignore */ }
    worker.terminate().catch(() => {});
    const err = new Error((ready.error && ready.error.message) || 'The database could not be opened.');
    if (ready.error && ready.error.code) err.code = ready.error.code;
    throw err;
  }

  return {
    info: ready.info || { kind: 'unknown', location: '' },
    exec(sql) { call({ op: 'exec', sql: String(sql), params: [] }); },
    get(sql, params) { return call({ op: 'get', sql: String(sql), params: params || [] }).row; },
    all(sql, params) { return call({ op: 'all', sql: String(sql), params: params || [] }).rows; },
    run(sql, params) { return call({ op: 'run', sql: String(sql), params: params || [] }); },
    close() {
      if (closed) return;
      try { call({ op: 'close' }); } catch { /* worker already gone */ }
      closed = true;
      try { port1.close(); } catch { /* ignore */ }
      worker.terminate().catch(() => {});
    },
  };
}
