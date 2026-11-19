import { data, redirectDocument } from "react-router";
import type { RouterContextProvider } from "react-router";

import { requestContext } from "../context.ts";

/** An API answer: its status and parsed JSON body (`null` when it has none). */
export interface ApiAnswer<T = unknown> {
  status: number;
  body: T;
  /** The API's `Retry-After` value on a 429, as it sent it. */
  retryAfter?: string;
}

const FORWARDED = ["cookie", "user-agent", "accept-language"] as const;

/**
 * Calls this app's own API in-process for a loader or action, carrying the
 * visitor's cookie and the session's CSRF header, as the browser would. A
 * loader may only read: a write while handling a `GET` throws, because a
 * cross-site link can trigger any loader. A 401 for a session that has ended
 * throws, so the workspace shows "Your session ended" rather than a page's
 * sign-in redirect winning.
 */
export async function callApi<T = unknown>(
  request: Request,
  context: Readonly<RouterContextProvider>,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<ApiAnswer<T>> {
  const method = init.method ?? "GET";
  if ((request.method === "GET" || request.method === "HEAD") && method !== "GET") {
    throw new Error(`${method} ${path} was called while handling a ${request.method} request.`);
  }
  const requestState = context.get(requestContext);
  const { api, setCookies, sessionEnded } = requestState;
  const headers = new Headers({ "x-csrf": "1" });
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (init.body !== undefined) headers.set("content-type", "application/json");
  const response = await api(
    new Request(new URL(path, request.url), {
      method,
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
  setCookies.push(...response.headers.getSetCookie());
  if (response.status === 401 && sessionEnded) {
    await response.body?.cancel();
    throw data(null, { status: 401 });
  }
  const retryAfter = response.status === 429 ? response.headers.get("retry-after") : null;
  if (retryAfter !== null) requestState.retryAfter = retryAfter;
  const text = await response.text();
  return {
    status: response.status,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller names the shape this app's own API answers
    body: (text ? JSON.parse(text) : null) as T,
    ...(retryAfter === null ? {} : { retryAfter }),
  };
}

/** Where a signed-out visitor is sent to sign in, coming back to `request`'s page. */
export function signInRedirect(request: Request): Response {
  const url = new URL(request.url);
  return redirectDocument(
    `/auth/login?return_to=${encodeURIComponent(`${url.pathname}${url.search}`)}`,
  );
}

/**
 * The body of a 2xx answer. A 401 sends the visitor to sign in; any other
 * status becomes the route's error boundary with that status; a 429 carries the
 * API's `Retry-After` for the boundary to say when to try again.
 */
export function expectOk<T>(request: Request, answer: ApiAnswer<T>): T {
  if (answer.status >= 200 && answer.status < 300) return answer.body;
  if (answer.status === 401) throw signInRedirect(request);
  throw data(answer.retryAfter === undefined ? null : { retryAfter: answer.retryAfter }, {
    status: answer.status,
  });
}

/** The organization the signed-in person acts in, or `null`. */
export async function activeOrganizationId(
  request: Request,
  context: Readonly<RouterContextProvider>,
): Promise<string | null> {
  const answer = expectOk(
    request,
    await callApi<{ activeOrganizationId: string | null }>(request, context, "/api/organizations"),
  );
  return answer.activeOrganizationId;
}

/** The API path of the organization the person acts in; a 404 when they act in none. */
export async function activeOrganizationBase(
  request: Request,
  context: Readonly<RouterContextProvider>,
): Promise<string> {
  const organizationId = await activeOrganizationId(request, context);
  if (!organizationId) throw data(null, { status: 404 });
  return `/api/organizations/${encodeURIComponent(organizationId)}`;
}
