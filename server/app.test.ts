import { createHmac, randomBytes } from "node:crypto";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";

import { Hono } from "hono";
import { afterAll, describe, expect, inject, it, vi } from "vitest";

import { REALM } from "../app/brand.ts";
import { requestContext } from "../app/context.ts";
import {
  BODY_LIMIT_BYTES,
  bodyLimitFor,
  createServerApp,
  isSameOriginRequest,
  pageSessionOf,
  WEBHOOK_BODY_LIMIT_BYTES,
} from "./app.ts";
import type { ServerLog } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect } from "./db/client.ts";
import { createLoadContext } from "./load-context.ts";

const ORIGIN = "http://localhost:8007";
const KEY = randomBytes(32);
const db = connect(inject("templateDatabaseUrl"));

const logged: { requests: string[]; errors: unknown[] } = { requests: [], errors: [] };
const LOG: ServerLog = {
  request: (line) => logged.requests.push(line),
  error: (error) => logged.errors.push(error),
};

function serverConfig(overrides: Record<string, string | undefined> = {}) {
  return readConfig({
    APP_ENV: "test",
    APP_ORIGIN: ORIGIN,
    UDIBO_ISSUER: "http://tenant.localhost:1",
    UDIBO_CLIENT_ID: "client",
    UDIBO_CLIENT_SECRET: "secret",
    UDIBO_WEBHOOK_SECRET: `whsec_${KEY.toString("base64url")}`,
    DATABASE_URL: "postgres://unused",
    SESSION_SECRET: randomBytes(32).toString("base64url"),
    ...overrides,
  });
}

function server(overrides: Record<string, string | undefined> = {}) {
  return createServerApp(serverConfig(overrides), db, LOG);
}

afterAll(async () => {
  await db.$client.end();
});

describe("createServerApp", () => {
  it("logs every request without its query values, which carry codes and state", async () => {
    logged.requests.length = 0;
    const secret = "authorization-code-value";
    await server().app.request(`${ORIGIN}/auth/callback?code=${secret}&state=abc`);
    expect(logged.requests.length).toBeGreaterThan(0);
    expect(logged.requests.join("\n")).toContain("/auth/callback");
    expect(logged.requests.join("\n")).not.toContain(secret);
  });

  it("writes request lines to stdout and error details to stderr with the default logger", async () => {
    const { app } = createServerApp(serverConfig(), db);
    const failure = new Error("The downstream service stopped.");
    app.get("/unavailable", () => {
      throw failure;
    });
    using output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    using errors = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect((await app.request(ORIGIN + "/unavailable")).status).toBe(500);
    expect(output).toHaveBeenCalledWith(expect.stringMatching(/GET.*unavailable.*\n$/));
    expect(errors).toHaveBeenCalledWith(failure.stack + "\n");
    delete failure.stack;
    expect((await app.request(ORIGIN + "/unavailable")).status).toBe(500);
    expect(errors).toHaveBeenLastCalledWith(failure.message + "\n");
  });

  it("installs unread-body handling on Node requests that get an early response", async () => {
    const { app } = server();
    const incoming = new IncomingMessage(new Socket());
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1));
        controller.close();
      },
    });
    const request = new Request(`${ORIGIN}/app/projects`, {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);
    const response = await app.fetch(request, { incoming });
    expect(response.status).toBe(403);
    expect(response.headers.get("connection")).toBe("close");
  });

  it("serves the signed-out session on the mounted auth router", async () => {
    const response = await server().app.request(ORIGIN + "/auth/session");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ isAuthenticated: false, user: null });
  });

  it("answers an unexpected failure with a bare 500, logging the error and showing none of it", async () => {
    logged.errors.length = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/api/oauth2/introspect")) {
        return Response.json({
          active: true,
          token_type: "Bearer",
          sub: "u1",
          client_id: "client",
          permissions: ["projects:read"],
        });
      }
      throw new TypeError("connect ECONNREFUSED 10.0.0.7:5432 password=hunter2");
    });
    const response = await server().app.request(`${ORIGIN}/api/projects`, {
      headers: { authorization: "Bearer opaque" },
    });
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(JSON.parse(body)).toEqual({
      error: "server_error",
      detail: "The server could not complete the request.",
    });
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("ECONNREFUSED");
    expect(String(logged.errors[0])).toContain("ECONNREFUSED");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("forbids framing on every answer, pages included, so no other site can overlay a confirmation", async () => {
    const outer = new Hono();
    outer.route("/", server().app);
    outer.get("*", (c) => c.html("<h1>Delete Acme?</h1>"));
    const answers = [
      await outer.request(`${ORIGIN}/app/settings?confirm=delete`),
      await outer.request(`${ORIGIN}/api/projects`),
      await outer.request(`${ORIGIN}/healthz`),
      await outer.request(`${ORIGIN}/app/settings`, {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      }),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([200, 401, 200, 403]);
    for (const answer of answers) {
      expect(answer.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(answer.headers.get("x-frame-options")).toBe("DENY");
    }
  });

  it("answers the health check without the tenant or the database", async () => {
    const response = await server().app.request("/healthz");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    const unrelatedHost = await server().app.request("http://evil.example/healthz");
    expect(await unrelatedHost.text()).toBe("ok");
  });

  it("refuses a form post to a page from another site before any action runs", async () => {
    const { app } = server();
    app.post("/app/settings", (c) => c.text("action ran"));
    const crossSite: Record<string, string>[] = [
      { origin: "https://evil.example" },
      { "sec-fetch-site": "cross-site" },
      {},
    ];
    for (const headers of crossSite) {
      const response = await app.request(`${ORIGIN}/app/settings`, { method: "POST", headers });
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("This form was sent from another site and was refused.");
    }
    const sameSite = await app.request(`${ORIGIN}/app/settings`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(await sameSite.text()).toBe("action ran");
  });

  it("guards a page whose path only begins like /api, /auth or /webhooks, as it guards every other page", async () => {
    const { app } = server();
    const lookalikes = ["/apiary", "/authors/new", "/webhooksmith", "/help/api/reference"];
    for (const path of lookalikes) app.post(path, (c) => c.text("action ran"));
    for (const path of lookalikes) {
      const response = await app.request(`${ORIGIN}${path}`, {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      });
      expect([path, response.status]).toEqual([path, 403]);
    }
  });

  it("leaves the bare auth namespace to its router", async () => {
    const response = await server().app.request("/auth", { method: "POST" });
    expect(response.status).toBe(404);
  });

  it("refuses every API route without a session, not just the listing", async () => {
    const { app } = server();
    for (const [method, path] of [
      ["GET", "/api/projects"],
      ["POST", "/api/projects"],
      ["GET", "/api/organizations"],
      ["POST", "/api/organizations/x/invitations"],
      ["GET", "/api/activity"],
      ["POST", "/api/offers/x/accept"],
    ] as const) {
      const response = await app.request(`${ORIGIN}${path}`, { method });
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(`Bearer realm="${REALM}"`);
    }
  });

  it("refuses every webhook delivery while no signing secret is configured", async () => {
    const { app } = server({ APP_ENV: "development", UDIBO_WEBHOOK_SECRET: undefined });
    const body = JSON.stringify({
      id: null,
      type: "webhook.test",
      occurredAt: new Date().toISOString(),
      tenantId: "t1",
      data: { actor: { type: null, id: null }, target: { type: null, id: null } },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    for (const key of [KEY, Buffer.alloc(0)]) {
      const signature = createHmac("sha256", key)
        .update(`d1.${timestamp}.${body}`)
        .digest("base64url");
      const response = await app.request(`${ORIGIN}/webhooks/udibo`, {
        method: "POST",
        headers: {
          "udibo-webhook-id": "d1",
          "udibo-webhook-timestamp": String(timestamp),
          "udibo-webhook-signature": `v1,${signature}`,
        },
        body,
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "invalid_signature" });
    }
  });

  it("names the session cookie __Host- behind https, so a browser keeps it Secure and host-only", () => {
    expect(server({ APP_ORIGIN: "https://app.example" }).auth.bff.cookieName).toMatch(/^__Host-/);
    expect(server().auth.bff.cookieName).not.toMatch(/^__Host-/);
  });

  it("knows its own session cookie by name, live or not", () => {
    const { carriesSession, auth } = server();
    expect(carriesSession(`a=1; ${auth.bff.cookieName}=x`)).toBe(true);
    expect(carriesSession("a=1")).toBe(false);
    expect(carriesSession(null)).toBe(false);
  });
});

const CHUNK_BYTES = 1024;
const LARGE_BODY_BYTES = 1024 * 1024;

/** A chunked stream of `bytes` bytes of `form` padding that counts what its reader pulls. */
function countingBody(bytes: number) {
  const encoded = new TextEncoder().encode(`name=x&pad=${"a".repeat(bytes)}`);
  const state = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (state.pulled >= encoded.byteLength) return controller.close();
        const chunk = encoded.subarray(state.pulled, state.pulled + CHUNK_BYTES);
        state.pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, state };
}

function streamedPost(
  stream: ReadableStream<Uint8Array>,
  headers: Record<string, string> = {},
): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: stream,
    duplex: "half",
  } as RequestInit;
}

async function formName(request: Request): Promise<string> {
  const name = (await request.formData()).get("name");
  return typeof name === "string" ? name : "";
}

describe("request body limit", () => {
  it("stops reading an anonymous form body to the API at the limit, before looking for a token in it", async () => {
    const { stream, state } = countingBody(LARGE_BODY_BYTES);
    const response = await server().app.request(`${ORIGIN}/api/projects`, streamedPost(stream));

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: "payload_too_large",
      detail: "The request body is too large.",
    });
    expect(state.pulled).toBeLessThanOrEqual(BODY_LIMIT_BYTES + CHUNK_BYTES);
  });

  it("stops reading a webhook delivery at the webhook limit, before checking its signature", async () => {
    const { stream, state } = countingBody(LARGE_BODY_BYTES);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await server().app.request(
      `${ORIGIN}/webhooks/udibo`,
      streamedPost(stream, {
        "content-type": "application/json",
        "udibo-webhook-id": "d1",
        "udibo-webhook-timestamp": timestamp,
        "udibo-webhook-signature": "v1,unchecked",
      }),
    );

    expect(response.status).toBe(413);
    expect(state.pulled).toBeLessThanOrEqual(WEBHOOK_BODY_LIMIT_BYTES + CHUNK_BYTES);
  });

  it("stops reading a page form post at the limit, before its action runs", async () => {
    const { app } = server();
    let actionRan = false;
    app.post("/app/projects/new", async (c) => {
      actionRan = true;
      return c.text(await formName(c.req.raw));
    });
    const { stream, state } = countingBody(LARGE_BODY_BYTES);
    const response = await app.request(
      `${ORIGIN}/app/projects/new`,
      streamedPost(stream, { "sec-fetch-site": "same-origin" }),
    );

    expect(response.status).toBe(413);
    expect(await response.text()).toBe("The request was too large to process.");
    expect(actionRan).toBe(false);
    expect(state.pulled).toBeLessThanOrEqual(BODY_LIMIT_BYTES + CHUNK_BYTES);
  });

  it("refuses a declared Content-Length over the limit without reading the body", async () => {
    for (const [path, limit] of [
      ["/api/projects", BODY_LIMIT_BYTES],
      ["/webhooks/udibo", WEBHOOK_BODY_LIMIT_BYTES],
    ] as const) {
      const { stream, state } = countingBody(LARGE_BODY_BYTES);
      const response = await server().app.request(
        `${ORIGIN}${path}`,
        streamedPost(stream, { "content-length": String(limit + 1) }),
      );
      expect(response.status, path).toBe(413);
      expect(state.pulled, path).toBe(0);
    }
  });

  it("hands a page action a form body of exactly the limit", async () => {
    const { app } = server();
    app.post("/app/projects/new", async (c) => c.text(await formName(c.req.raw)));
    const { stream } = countingBody(BODY_LIMIT_BYTES - "name=x&pad=".length);
    const response = await app.request(
      `${ORIGIN}/app/projects/new`,
      streamedPost(stream, { "sec-fetch-site": "same-origin" }),
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("x");
  });

  it("still answers an anonymous API request within the limit with 401, not 413", async () => {
    const { stream } = countingBody(BODY_LIMIT_BYTES - "name=x&pad=".length);
    const response = await server().app.request(`${ORIGIN}/api/projects`, streamedPost(stream));
    expect(response.status).toBe(401);
  });

  it("gives webhook paths the webhook limit and every other path the default", () => {
    expect(bodyLimitFor("/webhooks/udibo")).toBe(WEBHOOK_BODY_LIMIT_BYTES);
    expect(bodyLimitFor("/api/projects")).toBe(BODY_LIMIT_BYTES);
    expect(bodyLimitFor("/app/settings")).toBe(BODY_LIMIT_BYTES);
  });
});

describe("pageSessionOf", () => {
  it("names who acts for the person in a support session, and no one for their own sign-in", () => {
    const session = (act: unknown) =>
      pageSessionOf({
        isAuthenticated: true,
        user: { sub: "u1", name: "Ada", act },
        sessionExpiresIn: null,
        logoutUrl: null,
      });
    expect(session({ sub: "operator-1", client_id: "dashboard" })).toStrictEqual({
      isAuthenticated: true,
      user: { sub: "u1", name: "Ada" },
      actor: { sub: "operator-1" },
    });
    for (const act of [undefined, null, "operator-1", {}, { sub: "" }, { sub: 7 }]) {
      expect(session(act)).toStrictEqual({
        isAuthenticated: true,
        user: { sub: "u1", name: "Ada" },
      });
    }
  });

  it("keeps the person's id, name and organization, and nothing else", () => {
    expect(
      pageSessionOf({
        isAuthenticated: true,
        user: { sub: "u1", name: "Ada", organizationId: "o1", permissions: ["projects:write"] },
        sessionExpiresIn: 100,
        logoutUrl: "/auth/logout",
      }),
    ).toEqual({ isAuthenticated: true, user: { sub: "u1", name: "Ada", organizationId: "o1" } });
  });

  it("retains authentication while omitting absent optional claims", () => {
    expect(
      pageSessionOf({
        isAuthenticated: true,
        user: { sub: "person", organizationId: 4 },
        sessionExpiresIn: null,
        logoutUrl: null,
      }),
    ).toStrictEqual({ isAuthenticated: true, user: { sub: "person" } });
  });

  it("requires an authenticated session and a subject before presenting a profile", () => {
    const state = { sessionExpiresIn: null, logoutUrl: null };
    for (const profile of [
      { isAuthenticated: false, user: { sub: "u1" } },
      { isAuthenticated: true, user: { name: "Ada" } },
    ]) {
      expect(pageSessionOf({ ...state, ...profile })).toEqual({
        isAuthenticated: false,
        user: null,
      });
    }
  });

  it("reads a session without a person as signed out", () => {
    expect(
      pageSessionOf({ isAuthenticated: true, user: null, sessionExpiresIn: null, logoutUrl: null }),
    ).toEqual({ isAuthenticated: false, user: null });
  });
});

describe("isSameOriginRequest", () => {
  it("lets safe methods through and checks a write's Origin when the browser sends no fetch metadata", () => {
    for (const method of ["HEAD", "OPTIONS"]) {
      expect(isSameOriginRequest(new Request(ORIGIN, { method }), ORIGIN)).toBe(true);
    }
    expect(isSameOriginRequest(new Request(`${ORIGIN}/`), ORIGIN)).toBe(true);
    expect(
      isSameOriginRequest(
        new Request(`${ORIGIN}/`, { method: "POST", headers: { origin: ORIGIN } }),
        ORIGIN,
      ),
    ).toBe(true);
    expect(
      isSameOriginRequest(
        new Request(`${ORIGIN}/`, { method: "POST", headers: { "sec-fetch-site": "same-site" } }),
        ORIGIN,
      ),
    ).toBe(false);
  });
});

describe("createLoadContext", () => {
  it("hands pages the signed-out state, whether a stale cookie came with the request, and the API", async () => {
    const built = server();
    const app = new Hono();
    app.get("*", async (c) => {
      const context = await createLoadContext(built, c);
      const { session, sessionEnded, api, setCookies } = context.get(requestContext);
      const health = await api(new Request(`${ORIGIN}/healthz`));
      return c.json({ session, sessionEnded, setCookies, health: await health.text() });
    });
    const stale = await app.request(`${ORIGIN}/app`, {
      headers: { cookie: `${built.auth.bff.cookieName}=gone` },
    });
    expect(await stale.json()).toEqual({
      session: { isAuthenticated: false, user: null },
      sessionEnded: true,
      setCookies: [],
      health: "ok",
    });
    const fresh = await app.request(`${ORIGIN}/app`);
    expect(await fresh.json()).toMatchObject({ sessionEnded: false });
  });
});
