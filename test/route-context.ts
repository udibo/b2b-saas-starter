import { RouterContextProvider } from "react-router";

import { requestContext } from "../app/context.ts";
import type { RequestContext } from "../app/context.ts";
import type { PageSession } from "../server/app.ts";

/** A recorded call a loader or action made to the API. */
export interface ApiCall {
  method: string;
  path: string;
  body: unknown;
  headers: Headers;
}

/** The answer a fake API gives one call. */
export type FakeAnswer = { status: number; body?: unknown; headers?: Record<string, string> };

export const SIGNED_IN: PageSession = {
  isAuthenticated: true,
  user: { sub: "user-1", name: "Ada Lovelace", organizationId: "org-1" },
};

export const SIGNED_OUT: PageSession = { isAuthenticated: false, user: null };

/**
 * A router context whose API answers from `answer` and records every call,
 * for driving a loader or action without a server.
 */
export function routeContext(
  answer: (call: ApiCall) => FakeAnswer,
  overrides: Partial<Omit<RequestContext, "api">> = {},
): { context: RouterContextProvider; calls: ApiCall[]; setCookies: string[] } {
  const calls: ApiCall[] = [];
  const setCookies: string[] = [];
  const context = new RouterContextProvider();
  context.set(requestContext, {
    session: SIGNED_IN,
    sessionEnded: false,
    setCookies,
    ...overrides,
    api: async (request) => {
      const text = await request.text();
      const call: ApiCall = {
        method: request.method,
        path: `${new URL(request.url).pathname}${new URL(request.url).search}`,
        body: text ? JSON.parse(text) : undefined,
        headers: request.headers,
      };
      calls.push(call);
      const { status, body, headers } = answer(call);
      return body === undefined
        ? new Response(null, { status, headers })
        : Response.json(body, {
            status,
            headers: { "set-cookie": "refreshed=1; Path=/", ...headers },
          });
    },
  });
  return { context, calls, setCookies };
}

/** A same-origin request to a page of the app. */
export function pageRequest(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost:8007${path}`, {
    ...init,
    headers: new Headers([["cookie", "oauth2_session=abc"], ...new Headers(init.headers)]),
  });
}

/** A form post to a page of the app. */
export function formPost(path: string, fields: Record<string, string>): Request {
  return pageRequest(path, { method: "POST", body: new URLSearchParams(fields) });
}
