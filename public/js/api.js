export class ApiError extends Error {
  constructor(status, code, message, data) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data || {};
  }
}

// Clock offset between this device and the server (server time - device time).
const clock = { offset: 0 };

/** Current time as the server would see it, using the latest sync from response headers. */
export function serverNow() {
  return Date.now() + clock.offset;
}

export function clockOffset() {
  return clock.offset;
}

/**
 * JSON fetch wrapper. Every response carries X-Server-Time, which keeps the
 * client clock synced to the server for countdown display.
 */
export async function api(method, path, body, opts = {}) {
  const t0 = Date.now();
  const headers = {};
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: payload,
      credentials: 'same-origin',
      keepalive: !!opts.keepalive,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.', {});
  }
  const t1 = Date.now();
  const srv = Number(res.headers.get('X-Server-Time'));
  if (Number.isFinite(srv) && srv > 0) {
    clock.offset = srv - Math.round((t0 + t1) / 2);
  }
  let data = {};
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = {}; }
  }
  if (!res.ok) {
    if (res.status === 401 && !opts.allow401) {
      window.dispatchEvent(new CustomEvent('examx:unauthorized'));
    }
    throw new ApiError(
      res.status,
      data.error || 'ERROR',
      data.message || 'Something went wrong. Please try again.',
      data,
    );
  }
  return data;
}

/**
 * Download a server-generated file (for example an Excel template, credentials
 * sheet or results report). Uses the same cookies and returns a Blob; the caller
 * can save it through a temporary link.
 */
export async function apiDownload(method, path, body, fallbackName = 'download') {
  const headers = {};
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.', {});
  }
  if (!res.ok) {
    let data = {};
    try { data = await res.json(); } catch { data = {}; }
    throw new ApiError(res.status, data.error || 'ERROR', data.message || 'Could not download the file.', data);
  }
  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') || '';
  const m = /filename="?([^"]+)"?/i.exec(disp);
  const name = (m && m[1]) || fallbackName;
  saveBlob(blob, name);
  return { blob, filename: name };
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}
