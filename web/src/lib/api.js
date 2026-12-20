// One small helper for talking to the backend. Every request sends the session cookie,
// sends JSON, and turns error replies into an ApiError with a message that is safe to show.

const DEFAULT_PROD_API = 'https://visionhire-y4ta.onrender.com';

function normalizeBase(url) {
  return url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api$/, '');
}

function resolveApiBase() {
  const configured = import.meta.env.VITE_API_URL;
  if (configured && configured.trim()) return normalizeBase(configured);
  if (typeof window === 'undefined') return '';
  const { hostname, origin } = window.location;
  // Local dev uses Vite's /api proxy; hosting web/dist on the backend uses same-origin /api.
  if (hostname === 'localhost' || hostname === '127.0.0.1' || origin === DEFAULT_PROD_API) return '';
  return DEFAULT_PROD_API;
}

export const API_BASE = resolveApiBase();

/** Builds the full URL for an API path (works for both relative and cross-origin backends). */
export function apiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path === '/api' || path.startsWith('/api/') ? path : `/api${path.startsWith('/') ? '' : '/'}${path}`;
  return `${API_BASE}${normalized}`;
}

export class ApiError extends Error {
  constructor(status, code, message, data = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

/** The gap between the server's clock and this laptop's, so countdowns are right even if the laptop clock is wrong. */
let clockOffsetMs = 0;
export const serverNow = () => Date.now() + clockOffsetMs;
export function syncClock(serverIso, sentAt, receivedAt) {
  if (!serverIso) return;
  const t = Date.parse(serverIso);
  if (Number.isNaN(t)) return;
  clockOffsetMs = t - (sentAt + receivedAt) / 2;
}

export async function api(path, init = {}) {
  const sentAt = Date.now();
  let res;
  try {
    res = await fetch(apiUrl(path), {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      credentials: API_BASE ? 'include' : 'same-origin',
      headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the server. Check your internet connection.');
  }
  syncClock(res.headers.get('x-server-time'), sentAt, Date.now());
  if (res.status === 204) return undefined;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? `Something went wrong (${res.status}).`, e);
  }
  return data;
}

export const get = (path) => api(path);
export const post = (path, body = {}) => api(path, { method: 'POST', body });
export const put = (path, body) => api(path, { method: 'PUT', body });
export const patch = (path, body) => api(path, { method: 'PATCH', body });
export const del = (path) => api(path, { method: 'DELETE' });

export const errorText = (e) => (e instanceof Error ? e.message : 'Something went wrong.');
