import type { Context } from "hono";
import { RouterContextProvider } from "react-router";

import { requestContext } from "../app/context.ts";
import type { ServerApp } from "./app.ts";

/**
 * The router context for one page request: the signed-in state read from the
 * session cookie, and an in-process transport to this app's own API, so a
 * loader calls the API the way the browser would and every authorization
 * decision stays there.
 */
export async function createLoadContext(
  server: ServerApp,
  c: Context,
): Promise<RouterContextProvider> {
  const session = await server.readPageSession(c);
  const context = new RouterContextProvider();
  context.set(requestContext, {
    session,
    sessionEnded: !session.isAuthenticated && server.carriesSession(c.req.header("cookie") ?? null),
    api: (request) => Promise.resolve(server.app.fetch(request)),
    setCookies: [],
  });
  return context;
}
