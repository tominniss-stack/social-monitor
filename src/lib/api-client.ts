import { toast } from './toast';

/**
 * Client-side fetch wrapper for same-origin `/api/*` calls.
 *
 * Session expiry: when the Cloudflare Access session expires, same-origin
 * fetches receive a redirect to the Access login page (opaque under
 * `redirect: 'manual'`), a 401 from the proxy, or an HTML page. We reload so
 * the edge can re-run the login flow, at most once per RELOAD_GUARD_MS; a
 * second failure inside that window goes to /auth/denied instead of looping.
 *
 * 403 is NOT a session problem (H-4): the user is signed in but lacks a
 * membership or role. Reloading would loop forever, so the JSON is returned to
 * the caller and a notification explains why.
 *
 * Other non-2xx responses are returned as parsed JSON so callers can inspect
 * `{ error, details }`; unless `quiet` is set, the error is also shown as a toast.
 */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

const RELOAD_KEY = 'social_monitor_reauth_at';
const RELOAD_GUARD_MS = 15_000;

function reloadForReauth(reason: string): never {
  if (typeof window !== 'undefined') {
    let last = 0;
    try {
      last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
    } catch {
      // storage unavailable (privacy mode) — fall through to a single reload
    }
    if (Date.now() - last < RELOAD_GUARD_MS) {
      // A full page load is intended: it lets Cloudflare Access run its own login flow.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/auth/denied');
    } else {
      try {
        window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
      } catch {
        // ignore
      }
      window.location.reload();
    }
  }
  throw new ApiError(reason, 401);
}

export interface ApiFetchOptions {
  /** Do not show a toast for error responses (the caller displays its own message). */
  quiet?: boolean;
}

export async function apiFetch<T = any>(input: string, init?: RequestInit, opts: ApiFetchOptions = {}): Promise<T> {
  const res = await fetch(input, { ...init, redirect: 'manual' });

  if (res.type === 'opaqueredirect' || res.status === 0 || res.status === 401) {
    reloadForReauth('Session expired');
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    if (res.status === 403) {
      toast('You do not have access to this resource.', 'error');
      throw new ApiError('Forbidden', 403);
    }
    reloadForReauth('Non-JSON response');
  }

  const data = (await res.json()) as T & { error?: string; code?: string };

  if (res.status === 403) {
    if (data?.code === 'no_membership') {
      toast(data.error || 'Your account is not a member of any workspace.', 'error', { sticky: true, id: 'no_membership' });
    } else if (!opts.quiet) {
      toast(data?.error || 'You do not have permission to do that.', 'error');
    }
  } else if (!res.ok && !opts.quiet) {
    toast(data?.error || `Request failed (${res.status}).`, 'error');
  }

  return data;
}
