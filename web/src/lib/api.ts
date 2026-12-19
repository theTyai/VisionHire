// One small helper for talking to the backend. Every request sends the session cookie,
// sends JSON, and turns error replies into an ApiError with a message that is safe to show.

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

/** The gap between the server's clock and this laptop's, so countdowns are right even if the laptop clock is wrong. */
let clockOffsetMs = 0;
export const serverNow = () => Date.now() + clockOffsetMs;
export function syncClock(serverIso: string | null | undefined, sentAt: number, receivedAt: number) {
  if (!serverIso) return;
  const t = Date.parse(serverIso);
  if (Number.isNaN(t)) return;
  clockOffsetMs = t - (sentAt + receivedAt) / 2;
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const sentAt = Date.now();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the server. Check your internet connection.');
  }
  syncClock(res.headers.get('x-server-time'), sentAt, Date.now());
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? `Something went wrong (${res.status}).`, e);
  }
  return data as T;
}

export const get = <T,>(path: string) => api<T>(path);
export const post = <T,>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });
export const put = <T,>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const patch = <T,>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const del = <T,>(path: string) => api<T>(path, { method: 'DELETE' });

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
