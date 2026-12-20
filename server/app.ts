/**
 * The server half of the app as one Hono app: the health check, the sign-in
 * routes, this app's API and the webhook consumer. `server/index.ts` mounts it
 * ahead of React Router; tests drive it directly.
 *
 * @module
 */

import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { SessionState } from "@udibo/oauth2/client";
import { requestLogger } from "@udibo/oauth2/hono/log";

import { createApi } from "./api.ts";
import type { Config } from "./config.ts";
import { activityStore } from "./data/activity.ts";
import { projectStore } from "./data/projects.ts";
import type { Database } from "./db/client.ts";
import { createAuth } from "./oauth2.ts";
import type { Auth } from "./oauth2.ts";
import { createTenantApi } from "./tenant-api.ts";
import { receiveUnreadBody } from "./unread-body.ts";
import { readSignedDelivery } from "./webhook.ts";

/** What a page may show about the signed-in person: no token, no permissions. */
export interface PageSession {
  isAuthenticated: boolean;
  user: { sub: string; name?: string; organizationId?: string } | null;
  /**
   * Who is acting for the person, when this is a support session: the token's
   * RFC 8693 `act` claim. Absent for the person's own sign-in.
   */
  actor?: { sub: string };
}

/** The server app and what the page layer needs from it. */
export interface ServerApp {
  app: Hono;
  auth: Auth;
  /** The signed-in state for a page request, stripped to {@linkcode PageSession}. */
  readPageSession: (c: Context) => Promise<PageSession>;
  /** Whether the request carries this app's session cookie, live or not. */
  carriesSession: (cookieHeader: string | null) => boolean;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const KIB = 1024;

function isPagePath(path: string): boolean {
  return !/^\/(?:api|auth|webhooks)(?:\/|$)/.test(path);
}

/** The most bytes a request body may carry: a form or JSON document from a page or a client of `/api`. */
export const BODY_LIMIT_BYTES = 64 * KIB;

/** The most bytes a webhook delivery may carry. A delivery is one small, fixed-shape event, well under 1 KiB. */
export const WEBHOOK_BODY_LIMIT_BYTES = 16 * KIB;

/** The body limit for a request to `path`. */
export function bodyLimitFor(path: string): number {
  return path.startsWith("/webhooks/") ? WEBHOOK_BODY_LIMIT_BYTES : BODY_LIMIT_BYTES;
}

/**
 * Refuses a body over {@linkcode bodyLimitFor} with 413, before sign-in,
 * the API's token check, a webhook's signature check or a page action reads
 * it. A declared `Content-Length` over the limit is refused unread; a body
 * sent without one is counted as it arrives and read no further than the
 * limit. Mount it ahead of everything that reads a body.
 */
export function requestBodyLimit(): MiddlewareHandler {
  return async (c, next) => {
    const page = isPagePath(c.req.path);
    const limit = bodyLimit({
      maxSize: bodyLimitFor(c.req.path),
      onError: (context) =>
        page
          ? context.text("The request was too large to process.", 413)
          : context.json(
              { error: "payload_too_large", detail: "The request body is too large." },
              413,
            ),
    });
    return await limit(c, next);
  };
}

/** The fields of a session a page may render. */
export function pageSessionOf(session: SessionState): PageSession {
  const user = session.user;
  if (!session.isAuthenticated || !user || typeof user.sub !== "string") {
    return { isAuthenticated: false, user: null };
  }
  const actor = actorOf(user.act);
  return {
    isAuthenticated: true,
    user: {
      sub: user.sub,
      ...(typeof user.name === "string" ? { name: user.name } : {}),
      ...(typeof user.organizationId === "string" ? { organizationId: user.organizationId } : {}),
    },
    ...(actor ? { actor } : {}),
  };
}

function actorOf(act: unknown): { sub: string } | undefined {
  if (typeof act !== "object" || act === null) return undefined;
  const sub = (act as { sub?: unknown }).sub;
  return typeof sub === "string" && sub !== "" ? { sub } : undefined;
}

/**
 * Whether a state-changing request came from this app's own pages: the
 * browser's `Sec-Fetch-Site`, else `Origin`, must name this origin. A form post
 * from another site is refused before any action runs.
 */
export function isSameOriginRequest(request: Request, appOrigin: string): boolean {
  if (SAFE_METHODS.has(request.method)) return true;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";
  return request.headers.get("origin") === appOrigin;
}

/** Where the server writes its request log and unexpected errors; stdout and stderr by default. */
export interface ServerLog {
  request: (line: string) => void;
  error: (error: unknown) => void;
}

const DEFAULT_LOG: ServerLog = {
  request: (line) => process.stdout.write(`${line}\n`),
  error: (error) =>
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    ),
};

/**
 * Builds the server app for `config` on `db`. Every request is logged with its
 * query values redacted, because sign-in callbacks carry codes and state
 * there. Every answer, pages included, forbids framing. An unexpected error
 * answers a bare 500 and is logged, never shown.
 */
export function createServerApp(
  config: Config,
  db: Database,
  log: ServerLog = DEFAULT_LOG,
): ServerApp {
  const auth = createAuth(config, db);
  const activity = activityStore(db);
  const app = new Hono();
  app.use(receiveUnreadBody());

  app.use(requestLogger(log.request));
  app.use(async (c, next) => {
    await next();
    c.res.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
    c.res.headers.set("X-Frame-Options", "DENY");
  });
  app.onError((error, c) => {
    log.error(error);
    return c.json(
      { error: "server_error", detail: "The server could not complete the request." },
      500,
    );
  });

  app.get("/healthz", (c) => c.text("ok"));

  app.use("*", async (c, next) => {
    if (isPagePath(c.req.path) && !isSameOriginRequest(c.req.raw, config.appOrigin)) {
      return c.text("This form was sent from another site and was refused.", 403);
    }
    return await next();
  });
  app.use(requestBodyLimit());

  app.route("/auth", auth.bff.routes());
  app.route(
    "/api",
    createApi({
      auth,
      tenant: createTenantApi(config.issuer),
      projects: projectStore(db),
      activity,
      appOrigin: config.appOrigin,
      webhooksConnected: config.webhookSecret !== undefined,
    }),
  );

  app.post("/webhooks/udibo", async (c) => {
    const secret = config.webhookSecret;
    const delivery = secret ? await readSignedDelivery(c.req.raw, secret) : null;
    if (!delivery) return c.json({ error: "invalid_signature" }, 401);
    await activity.record(delivery);
    return c.body(null, 204);
  });

  return {
    app,
    auth,
    readPageSession: async (c) => pageSessionOf(await auth.bff.readSession(c)),
    carriesSession: (cookieHeader) =>
      (cookieHeader ?? "")
        .split(";")
        .some((entry) => entry.split("=")[0]?.trim() === auth.bff.cookieName),
  };
}
