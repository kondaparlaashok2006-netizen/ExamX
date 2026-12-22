export const state = { user: null };

export function setUser(user) {
  state.user = user || null;
}

export function homePath(role) {
  return role === 'admin' ? '/admin' : role === 'faculty' ? '/faculty' : '/student';
}

export function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path);
  else history.pushState({}, '', path);
  window.dispatchEvent(new Event('examx:navigate'));
}

/** Re-run the router for the current URL (re-fetch + re-render the page). */
export function refresh() {
  window.dispatchEvent(new Event('examx:navigate'));
}
