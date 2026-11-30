import { apiFetch } from './apiAuth';

/**
 * Result of a console API read: the parsed body, or the reason it is missing.
 *
 * The views used to ignore a non-2xx answer and a network failure, so a server error left them
 * on "Loading..." forever or showed an empty table that looked like real data. Every loader
 * goes through this helper and shows `error` instead.
 */
export type ApiJsonResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

export async function fetchApiJson<T>(url: string, init?: RequestInit): Promise<ApiJsonResult<T>> {
  let resp: Response;
  try {
    resp = await apiFetch(url, init);
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  }
  const body = (await resp.json().catch(() => null)) as unknown;
  if (!resp.ok) {
    const serverError =
      body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : null;
    return { ok: false, status: resp.status, error: serverError ?? `HTTP ${resp.status}` };
  }
  return { ok: true, data: body as T };
}

/**
 * Downloads an API response as a file through apiFetch, so the session token is sent. A plain
 * `<a href="/api/...">` carries no token and gets 401 whenever authentication is enforced.
 * Throws with the server's error message when the request fails.
 */
export async function downloadApiFile(url: string, filename: string): Promise<void> {
  const resp = await apiFetch(url);
  if (!resp.ok) {
    const body = (await resp.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${resp.status}`);
  }
  const blob = await resp.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}
