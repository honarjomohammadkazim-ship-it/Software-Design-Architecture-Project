// API client. On the web the API is on the same origin (Vite proxy or the Node server serving /web/dist).
// In the Android/iOS app the server address is set on the sign-in screen and kept in localStorage.
const KEY = 'be.session';
const BASE_KEY = 'be.apiBase';

const safe = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export const isNative = () => typeof window !== 'undefined' && (/BuyEasyApp/.test(navigator.userAgent) || !!window.Capacitor?.isNativePlatform?.() || location.hostname === 'buyeasy.app');

export function apiBase() {
  return safe.get(BASE_KEY) || import.meta.env.VITE_API_URL || (isNative() ? 'http://10.0.2.2:4000' : '');
}
export const setApiBase = (v) => safe.set(BASE_KEY, v ? v.replace(/\/+$/, '') : null);
export const needsServerSetting = () => isNative();
export const fileUrl = (u) => (!u ? null : /^(https?:|data:|blob:)/.test(u) ? u : apiBase() + u);

export function getSession() {
  try { return JSON.parse(safe.get(KEY)) || null; } catch { return null; }
}
export function setSession(s) {
  safe.set(KEY, s ? JSON.stringify(s) : null);
  window.dispatchEvent(new Event('be:session'));
}

let refreshing = null;
async function refresh() {
  const s = getSession();
  if (!s?.refreshToken) throw new Error('Signed out');
  refreshing ??= fetch(apiBase() + '/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: s.refreshToken }) })
    .then(async (r) => { if (!r.ok) throw new Error('Session expired'); const n = await r.json(); setSession(n); return n; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function api(path, { method = 'GET', body, form, retry = true } = {}) {
  const s = getSession();
  const headers = {};
  if (s?.accessToken) headers.Authorization = `Bearer ${s.accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(apiBase() + '/api' + path, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
  } catch {
    throw new Error(`Can't reach the Buy Easy server at ${apiBase() || location.origin}. Check that it is running and the address is right.`);
  }
  if (res.status === 401 && retry && s?.refreshToken) {
    try { await refresh(); return api(path, { method, body, form, retry: false }); } catch { setSession(null); }
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export const money = (cents, cur = 'USD') => (cents == null ? '—' : (cents / 100).toLocaleString('en-US', { style: 'currency', currency: cur, maximumFractionDigits: cents >= 1e6 ? 0 : 2 }));
export const num = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export const when = (s) => {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
export const day = (s) => (s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const ago = (s) => {
  const t = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z').getTime();
  const m = Math.round((Date.now() - t) / 6e4);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
};
