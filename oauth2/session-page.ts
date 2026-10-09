/**
 * Who is signed in, read once per page request on the server so a signed-in
 * page renders signed in without JavaScript. Server-only.
 *
 * The state is for display: the person's id and username, the id of the
 * organization the session acts in, whether a session is live, and when its
 * access token lapses. It carries no token, and nothing authorizes from it.
 * `/api` still authorizes every request from the token the session holds,
 * introspected on each call.
 *
 * @module
 */

import type { MiddlewareHandler } from "hono";
import { createContext } from "react-router";
import type { AppEnv } from "@udibo/juniper/server";
import { type SessionState, SIGNED_OUT } from "@udibo/oauth2/client";

import { bff } from "@/oauth2/server.ts";

/** The session state the root loader hands the layout; signed out when no middleware set it. */
export const sessionPageContext = createContext<SessionState>(SIGNED_OUT);

/**
 * The fields a page may show. Everything else on the session stays on the
 * server. `organizationId` is how the switcher marks the active organization.
 */
export function displayState(session: SessionState): SessionState {
  const { user } = session;
  return {
    isAuthenticated: session.isAuthenticated,
    user: user
      ? {
        sub: user.sub,
        ...(typeof user.username === "string"
          ? { username: user.username }
          : {}),
        ...(typeof user.organizationId === "string"
          ? { organizationId: user.organizationId }
          : {}),
      }
      : null,
    sessionExpiresIn: session.sessionExpiresIn,
    logoutUrl: session.logoutUrl,
  };
}

const NOT_A_PAGE = /^\/(?:api|auth|build)(?:\/|$)|^\/healthz\/?$/;

function listPublicFiles(): Set<string> {
  const files = new Set<string>();
  const visit = (directory: URL, prefix: string): void => {
    let entries: Deno.DirEntry[];
    try {
      entries = [...Deno.readDirSync(directory)];
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      throw error;
    }
    for (const entry of entries) {
      if (prefix === "" && entry.name === "build") continue;
      if (entry.isDirectory) {
        visit(new URL(`${entry.name}/`, directory), `${prefix}${entry.name}/`);
      } else files.add(`/${prefix}${entry.name}`);
    }
  };
  visit(new URL("../public/", import.meta.url), "");
  return files;
}

const PUBLIC_FILES = listPublicFiles();

/**
 * Reads the request's session into {@linkcode sessionPageContext} and marks the
 * response as one person's. Only paths no page renders the session on are
 * skipped: `/api`, `/auth`, `/build`, `/healthz` and the files in `public/` as
 * of startup, decided on the decoded path routing uses. A page path is never
 * skipped, whatever it looks like. A missing path under one of those prefixes
 * still reaches the catch-all not-found page, which renders signed out and
 * carries no personal data.
 */
export const readSessionForPage: MiddlewareHandler<AppEnv> = async (
  c,
  next,
) => {
  const path = c.req.path;
  if (NOT_A_PAGE.test(path) || PUBLIC_FILES.has(path)) return await next();
  c.get("context").set(
    sessionPageContext,
    displayState(await bff.readSession(c)),
  );
  await next();
  c.header("Cache-Control", "private, no-store");
};
