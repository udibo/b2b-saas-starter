/**
 * How this app's own pages call this app's own `/api/*` routes: the session
 * cookie, plus the CSRF header the BFF requires on a credentialed request.
 * Browser-safe — nothing here imports server code, and no token ever reaches
 * it. The tenant calls those routes relay are in `udibo/tenant-api.ts`.
 *
 * @module
 */

/** What an API route answered: its status, and the parsed body or `null`. */
export interface ApiAnswer {
  status: number;
  body: unknown;
}

/**
 * Calls this app's API as the signed-in person. The `x-csrf` header is not
 * decoration: the BFF refuses a cookie-carrying request without it, which is
 * what keeps another site's form from spending this session.
 */
export async function callApi(
  path: string,
  init?: RequestInit,
): Promise<ApiAnswer> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { "x-csrf": "1", ...init?.headers },
  });
  return {
    status: response.status,
    body: await response.json().catch(() => null),
  };
}

/** {@linkcode callApi} with a JSON body, for this app's own writes. */
export function send(path: string, body: unknown): Promise<ApiAnswer> {
  return callApi(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * The tenant's own sentence out of a refused answer, or `fallback`. Rendering
 * the tenant's reason rather than one of your own is what keeps a screen
 * honest about why something was refused.
 */
export function detailOf(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" ? detail : fallback;
}

/** Maps stable application refusal codes to product copy, with a context-specific fallback. */
export function problemFor(body: unknown, fallback: string): string {
  const code = (body as { code?: unknown } | null)?.code;
  if (code === "project_read_forbidden") {
    return "You cannot read this project. Ask an administrator if you need access.";
  }
  if (code === "archive_forbidden") {
    return "You cannot archive this project. Ask an owner or administrator.";
  }
  return fallback;
}
