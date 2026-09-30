/**
 * This app's own tests, run with `deno task test` against a fake tenant
 * from `@udibo/oauth2/testing`. They start the app as a subprocess configured
 * the way the README configures it, on a throwaway database created on
 * `DATABASE_URL`'s server, and drive its sign-in, its API and its webhook
 * consumer. The fake also models the organization API used by the demo.
 *
 * @module
 */

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { Client } from "pg";

import { createFakeTenant, type FakeTenant } from "@udibo/oauth2/testing";

import { pageTitle, REALM } from "./brand.ts";
import { migrateDatabase } from "./db/migrate.ts";

const CLIENT = { id: "b2b-saas", secret: "b2b-saas-secret" };

function closeQuietly(connection: Deno.Conn): void {
  try {
    connection.close();
  } catch (error) {
    if (!(error instanceof Deno.errors.BadResource)) throw error;
  }
}

async function pump(from: Deno.TcpConn, to: Deno.TcpConn): Promise<void> {
  const buffer = new Uint8Array(64 * 1024);
  for (let read; (read = await from.read(buffer)) !== null;) {
    for (let written = 0; written < read;) {
      written += await to.write(buffer.subarray(written, read));
    }
  }
  await to.closeWrite();
}

/**
 * A loopback origin this suite holds for its whole run, relaying each
 * connection byte for byte to the port the app listens on. The app's origin
 * has to exist before the app starts, and a port found free and released for
 * the app to bind can be taken first by any process on the machine, which then
 * answers as this app.
 */
class HeldOrigin {
  readonly #listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  readonly #connections = new Set<Deno.Conn>();
  readonly #relays: Promise<void>[] = [];
  #accepting: Promise<void> = Promise.resolve();

  readonly origin = `http://127.0.0.1:${this.#listener.addr.port}`;

  relayTo(port: number): void {
    this.#accepting = (async () => {
      for await (const client of this.#listener) {
        this.#relays.push(this.#relay(client, port));
      }
    })();
  }

  async #relay(client: Deno.TcpConn, port: number): Promise<void> {
    this.#connections.add(client);
    const app = await Deno.connect({ hostname: "127.0.0.1", port }).catch(
      () => null,
    );
    if (!app) return closeQuietly(client);
    this.#connections.add(app);
    try {
      await Promise.all([pump(client, app), pump(app, client)]).catch(() =>
        undefined
      );
    } finally {
      closeQuietly(client);
      closeQuietly(app);
    }
  }

  async close(): Promise<void> {
    this.#listener.close();
    await this.#accepting;
    this.#connections.forEach(closeQuietly);
    await Promise.allSettled(this.#relays);
    this.#connections.forEach(closeQuietly);
  }
}

/**
 * Echoes a child's stderr and resolves with the port named by the
 * `Listening on` line `Deno.serve` prints once it has bound, or rejects if the
 * child exits or `timeoutMs` passes before it prints one.
 */
function listeningPort(
  child: Deno.ChildProcess,
  timeoutMs: number,
): { port: Promise<number>; echoed: Promise<void> } {
  const { promise: port, resolve, reject } = Promise.withResolvers<number>();
  AbortSignal.timeout(timeoutMs).addEventListener("abort", () =>
    reject(
      new Error(`the app did not print Listening on within ${timeoutMs}ms`),
    ));
  const [echo, scan] = child.stderr.tee();
  const echoed = echo.pipeTo(Deno.stderr.writable, { preventClose: true });
  (async () => {
    let text = "";
    for await (const chunk of scan.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      const listening = text.match(
        /Listening on http:\/\/127\.0\.0\.1:(\d+)\//,
      );
      if (listening) return resolve(Number(listening[1]));
    }
    reject(new Error("the app exited before it listened; see its stderr"));
  })();
  return { port, echoed };
}

async function stop(child: Deno.ChildProcess): Promise<void> {
  try {
    child.kill();
  } catch (error) {
    const exited = error instanceof TypeError ||
      error instanceof Deno.errors.NotFound;
    if (!exited) throw error;
  }
  await child.status;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-")
    .replace(/\//g, "_").replace(/=+$/, "");
}

async function onDatabaseServer(sql: string): Promise<void> {
  const maintenance = new URL(Deno.env.get("DATABASE_URL")!);
  maintenance.pathname = "/postgres";
  const client = new Client({ connectionString: maintenance.href });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/** A cookie jar that follows redirects itself, so each hop's cookies land. */
class Browser {
  #cookies = new Map<string, string>();

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.#cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.#cookies].map(([name, value]) => `${name}=${value}`).join(
          "; ",
        ),
      );
    }
    const response = await fetch(url, {
      ...init,
      headers,
      redirect: "manual",
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      this.#cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  async follow(url: string): Promise<Response> {
    let response = await this.fetch(url);
    for (let hop = 0; response.headers.has("location") && hop < 10; hop++) {
      await response.body?.cancel();
      url = new URL(response.headers.get("location")!, url).href;
      response = await this.fetch(url);
    }
    return response;
  }
}

/** `text` as React writes it into HTML. */
function escapedHtml(text: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#x27;",
  };
  return text.replace(/[&<>"']/g, (character) => entities[character]);
}

describe("the b2b-saas app", () => {
  let tenant: FakeTenant;
  let tenantServer: Deno.HttpServer<Deno.NetAddr>;
  let app: Deno.ChildProcess;
  let appStderr: Promise<void>;
  let heldOrigin: HeldOrigin;
  let appOrigin: string;
  const webhookKey = crypto.getRandomValues(new Uint8Array(32));
  const webhookSecret = `whsec_${base64url(webhookKey)}`;
  const databaseName = `b2b_saas_test_${crypto.randomUUID().slice(0, 8)}`;

  async function setUp(): Promise<void> {
    tenantServer = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen() {} },
      (request) => tenant.fetch(request),
    );
    tenant = await createFakeTenant({
      issuer: `http://127.0.0.1:${tenantServer.addr.port}`,
    });
    heldOrigin = new HeldOrigin();
    appOrigin = heldOrigin.origin;
    await tenant.addClient({
      ...CLIENT,
      redirectUris: [`${appOrigin}/auth/callback`],
    });
    await tenant.addUser({
      id: "ada",
      username: "ada",
      permissions: ["projects:read"],
    });
    await tenant.addUser({ id: "bob", username: "bob" });
    tenant.addOrganization({ id: "org-a", slug: "a", name: "Org A" });
    tenant.addOrganization({ id: "org-b", slug: "b", name: "Org B" });
    tenant.addOrganization({ id: "org-c", slug: "c", name: "Org C" });
    tenant.addMember("org-a", "ada", {
      roles: ["member"],
      permissions: ["projects:archive"],
    });
    tenant.addMember("org-b", "ada", { roles: ["member"] });
    tenant.addMember("org-a", "bob", { roles: ["member"] });

    const databaseUrl = new URL(Deno.env.get("DATABASE_URL")!);
    await onDatabaseServer(`CREATE DATABASE "${databaseName}"`);
    databaseUrl.pathname = `/${databaseName}`;
    await migrateDatabase(databaseUrl.href);

    app = new Deno.Command(Deno.execPath(), {
      args: ["run", "-P=serve", "--env-file", "main.ts"],
      cwd: import.meta.dirname,
      env: {
        APP_ENV: "",
        APP_ORIGIN: appOrigin,
        UDIBO_ISSUER: tenant.issuer,
        UDIBO_CLIENT_ID: CLIENT.id,
        UDIBO_CLIENT_SECRET: CLIENT.secret,
        UDIBO_WEBHOOK_SECRET: webhookSecret,
        DATABASE_URL: databaseUrl.href,
        DENO_SERVE_ADDRESS: "tcp:127.0.0.1:0",
      },
      stdout: "null",
      stderr: "piped",
    }).spawn();
    const listening = listeningPort(app, 30_000);
    appStderr = listening.echoed;
    heldOrigin.relayTo(await listening.port);
  }

  async function tearDown(): Promise<void> {
    await heldOrigin?.close();
    if (app) await stop(app);
    await appStderr;
    await tenantServer?.shutdown();
    await onDatabaseServer(
      `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
    );
  }

  beforeAll(async () => {
    try {
      await setUp();
    } catch (error) {
      await tearDown();
      throw error;
    }
  });

  afterAll(tearDown);

  async function api(
    userId: string,
    path: string,
    options: { organizationId?: string; method?: string } = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const token = await tenant.issueAccessToken({
      clientId: CLIENT.id,
      userId,
      organizationId: options.organizationId,
    });
    const response = await fetch(`${appOrigin}/api${path}`, {
      method: options.method ?? "GET",
      headers: { authorization: `Bearer ${token}` },
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : {} };
  }

  async function deliver(
    event: Record<string, unknown>,
    options: { deliveryId?: string; timestamp?: number; key?: Uint8Array } = {},
  ): Promise<number> {
    const deliveryId = options.deliveryId ?? crypto.randomUUID();
    const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
    const body = JSON.stringify(event);
    const key = await crypto.subtle.importKey(
      "raw",
      (options.key ?? webhookKey) as BufferSource,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${deliveryId}.${timestamp}.${body}`),
    );
    const response = await fetch(`${appOrigin}/webhooks/udibo`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "udibo-webhook-id": deliveryId,
        "udibo-webhook-timestamp": String(timestamp),
        "udibo-webhook-signature": `v1,${base64url(new Uint8Array(signature))}`,
      },
      body,
    });
    await response.body?.cancel();
    return response.status;
  }

  const memberJoined = (organizationId: string) => ({
    id: crypto.randomUUID(),
    type: "admin.organization.member.added",
    occurredAt: new Date().toISOString(),
    tenantId: "tenant",
    data: {
      actor: { type: "user", id: "ada" },
      target: { type: "organization", id: organizationId },
    },
  });

  const projectIds = (body: Record<string, unknown>) =>
    (body.projects as { id: string }[]).map((project) => project.id).sort();

  it("serves health checks without authentication even with an unrelated Host", async () => {
    const response = await fetch(`${appOrigin}/healthz`, {
      headers: { host: "health.example" },
    });
    assertEquals(response.status, 200);
    assertEquals(await response.text(), "ok");
  });

  it("names itself from brand.ts in its page title and its API realm, and serves its favicon", async () => {
    const page = await fetch(`${appOrigin}/`);
    const html = await page.text();
    assertStringIncludes(
      html,
      `<title>${escapedHtml(pageTitle("Welcome"))}</title>`,
    );
    assertStringIncludes(html, '<link rel="icon" href="/favicon.svg"');

    const favicon = await fetch(`${appOrigin}/favicon.svg`);
    await favicon.body?.cancel();
    assertEquals(favicon.status, 200);
    assertStringIncludes(
      favicon.headers.get("content-type") ?? "",
      "image/svg+xml",
    );

    const refused = await fetch(`${appOrigin}/api/projects`);
    await refused.body?.cancel();
    assertEquals(refused.status, 401);
    assertStringIncludes(
      refused.headers.get("www-authenticate") ?? "",
      `realm="${REALM}"`,
    );
  });

  it("signs a person in through the tenant and back to a session of their own", async () => {
    tenant.signInAs("ada", { organizationId: "org-a" });
    const browser = new Browser();
    const landed = await browser.follow(`${appOrigin}/auth/login`);
    await landed.body?.cancel();
    const session = await browser.fetch(`${appOrigin}/auth/session`, {
      headers: { "x-csrf": "1" },
    });
    const body = await session.json();
    assertEquals(body.isAuthenticated, true);
    assertEquals(body.user.sub, "ada");
  });

  it("refuses the project list to a person whose claim lacks projects:read", async () => {
    assertEquals((await api("bob", "/projects")).status, 403);
  });

  it("lists every organization's projects with no organization picked, and one organization's when one is", async () => {
    const everywhere = await api("ada", "/projects");
    assertEquals(everywhere.status, 200);
    assertEquals(projectIds(everywhere.body), [
      "org-a-onboarding",
      "org-a-roadmap",
      "org-b-onboarding",
      "org-b-roadmap",
    ]);
    const inA = await api("ada", "/projects", { organizationId: "org-a" });
    assertEquals(projectIds(inA.body), ["org-a-onboarding", "org-a-roadmap"]);
  });

  it("renders a signed-out landing and guards workspace navigation before JavaScript", async () => {
    const page = await fetch(`${appOrigin}/`);
    const html = await page.text();
    assertStringIncludes(html, 'href="/auth/login"');
    assertStringIncludes(html, "Plan and track projects with your team.");
    assertEquals((html.match(/<h1(?:>|\s)/g) ?? []).length, 1);
    assert(!html.includes("Loading…"));
    assert(!html.includes("How this page was authorized"));
    assert(!html.includes("/api/check"));
    const guarded = await fetch(`${appOrigin}/app/projects?view=active`, {
      redirect: "manual",
    });
    await guarded.body?.cancel();
    assertEquals(guarded.status, 302);
    assertEquals(
      guarded.headers.get("location"),
      "/auth/login?return_to=%2Fapp%2Fprojects%3Fview%3Dactive",
    );
    const missing = await fetch(`${appOrigin}/nope`);
    assertStringIncludes(await missing.text(), "Page not found");
  });

  for (
    const [path, destination] of [
      ["/app", "/app/projects"],
      ["/app/settings", "/app/settings/members"],
    ]
  ) {
    it(`redirects the signed-in ${path} entry to its default page`, async () => {
      tenant.signInAs("ada", { organizationId: "org-a" });
      const browser = new Browser();
      const signedIn = await browser.follow(`${appOrigin}/auth/login`);
      await signedIn.body?.cancel();
      const response = await browser.fetch(`${appOrigin}${path}`, {
        redirect: "manual",
      });
      await response.body?.cancel();
      assertEquals(response.status, 302);
      assertEquals(response.headers.get("location"), destination);
    });
  }

  it("keeps a refused organization switch visible after redirecting into the workspace", async () => {
    tenant.signInAs("ada", { organizationId: "org-a" });
    const browser = new Browser();
    const signedIn = await browser.follow(`${appOrigin}/auth/login`);
    await signedIn.body?.cancel();
    const landing = await browser.fetch(
      `${appOrigin}/?organization-switch=unavailable`,
    );
    await landing.body?.cancel();
    assertEquals(landing.status, 302);
    assertEquals(
      landing.headers.get("location"),
      "/app/projects?organization-switch=unavailable",
    );
    const workspace = await browser.follow(
      `${appOrigin}${landing.headers.get("location")}`,
    );
    assertStringIncludes(
      await workspace.text(),
      "organization is not available",
    );
  });

  it("reads project details within the credential scope and checks archive access live", async () => {
    await api("ada", "/projects");
    const allowed = await api("ada", "/projects/org-a-roadmap");
    assertEquals(allowed.status, 200);
    assertEquals(allowed.body.canArchive, true);
    const crossOrganization = await api("ada", "/projects/org-b-roadmap", {
      organizationId: "org-a",
    });
    assertEquals(crossOrganization.status, 200);
    assertEquals(crossOrganization.body.canArchive, false);
    const unknown = await api("ada", "/projects/missing", {
      organizationId: "org-a",
    });
    assertEquals(unknown.status, 404);
    const ownOther = await api("ada", "/projects/org-b-roadmap", {
      organizationId: "org-b",
    });
    assertEquals(ownOther.status, 200);
    assertEquals(ownOther.body.canArchive, false);
    assertEquals((await api("bob", "/projects/org-a-roadmap")).status, 403);
    await tenant.addUser({
      id: "detail-outsider",
      username: "detail-outsider",
      permissions: ["projects:read"],
    });
    tenant.addMember("org-c", "detail-outsider", { roles: ["member"] });
    assertEquals((await api("detail-outsider", "/projects")).status, 200);
    const existingForeign = await api(
      "detail-outsider",
      "/projects/org-c-roadmap",
    );
    assertEquals(existingForeign.status, 200);
    assertEquals(
      (existingForeign.body.project as { id: string }).id,
      "org-c-roadmap",
    );
    assertEquals(await api("ada", "/projects/org-c-roadmap"), unknown);
  });

  it("does not spend an organization-scoped read permission on another organization's detail", async () => {
    await tenant.addUser({ id: "scoped-reader", username: "scoped-reader" });
    tenant.addMember("org-a", "scoped-reader", {
      roles: ["member"],
      permissions: ["projects:read"],
    });
    tenant.addMember("org-b", "scoped-reader", { roles: ["member"] });
    const allowed = await api("scoped-reader", "/projects/org-a-roadmap", {
      organizationId: "org-a",
    });
    assertEquals(allowed.status, 200);
    const refused = await api("scoped-reader", "/projects/org-b-roadmap", {
      organizationId: "org-a",
    });
    assertEquals(refused.status, 403);
    assertEquals(refused.body.code, "project_read_forbidden");
  });

  it("archives only where the tenant answers that the person holds projects:archive", async () => {
    await api("ada", "/projects");
    const allowed = await api("ada", "/projects/org-a-roadmap/archive", {
      method: "POST",
    });
    assertEquals(allowed.status, 200);
    assertEquals(
      (allowed.body.project as { archived: boolean }).archived,
      true,
    );

    const refused = await api("ada", "/projects/org-b-roadmap/archive", {
      method: "POST",
    });
    assertEquals(refused.status, 403);
  });

  it("answers a project in an organization the person has not joined as not found", async () => {
    await tenant.addUser({
      id: "cy",
      username: "cy",
      permissions: ["projects:read"],
    });
    tenant.addMember("org-c", "cy", { roles: ["member"] });
    await api("cy", "/projects");
    const response = await api("ada", "/projects/org-c-roadmap/archive", {
      method: "POST",
    });
    assertEquals(response.status, 404);
  });

  it("records a signed delivery once, however often it is retried, for the organization's members to read", async () => {
    const event = memberJoined("org-a");
    const deliveryId = crypto.randomUUID();
    assertEquals(await deliver(event, { deliveryId }), 204);
    assertEquals(await deliver(event, { deliveryId }), 204);

    const feed = await api("bob", "/activity");
    const entries = (feed.body.activity as { deliveryId: string }[])
      .filter((entry) => entry.deliveryId === deliveryId);
    assertEquals(entries.length, 1);

    await tenant.addUser({ id: "dee", username: "dee" });
    tenant.addMember("org-b", "dee", { roles: ["member"] });
    const elsewhere = await api("dee", "/activity");
    assert(
      !(elsewhere.body.activity as { deliveryId: string }[]).some((entry) =>
        entry.deliveryId === deliveryId
      ),
      "another organization's member must not read the delivery",
    );
  });

  it("refuses a delivery signed with another secret, or signed too long ago", async () => {
    const forged = crypto.getRandomValues(new Uint8Array(32));
    assertEquals(await deliver(memberJoined("org-a"), { key: forged }), 401);
    const stale = Math.floor(Date.now() / 1000) - 3600;
    assertEquals(
      await deliver(memberJoined("org-a"), { timestamp: stale }),
      401,
    );
  });
});

Deno.test("refuses every webhook delivery when development has no signing secret", async () => {
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      "eval",
      `
      const { default: app } = await import("./routes/webhooks/main.ts");
      const results = [];
      for (const headers of [undefined, {
        "udibo-webhook-id": crypto.randomUUID(),
        "udibo-webhook-timestamp": String(Math.floor(Date.now() / 1000)),
        "udibo-webhook-signature": "v1,invalid",
      }]) {
        const response = await app.request("/udibo", { method: "POST", headers, body: "{}" });
        results.push({ status: response.status, body: await response.json().catch(() => null) });
      }
      console.log(JSON.stringify(results));
    `,
    ],
    cwd: import.meta.dirname,
    env: {
      APP_ENV: "development",
      OTEL_DENO: "false",
      APP_ORIGIN: "http://127.0.0.1:1",
      UDIBO_ISSUER: "http://127.0.0.1:1",
      UDIBO_CLIENT_ID: "webhook-test",
      UDIBO_CLIENT_SECRET: "webhook-test-secret",
      UDIBO_WEBHOOK_SECRET: "",
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(code, 0, new TextDecoder().decode(stderr));
  assertEquals(JSON.parse(new TextDecoder().decode(stdout)), [
    { status: 401, body: { error: "invalid_signature" } },
    { status: 401, body: { error: "invalid_signature" } },
  ]);
});

Deno.test("refuses app startup without a webhook secret outside explicit development", async () => {
  for (
    const environment of ["", "test", "production", "staging", "Development"]
  ) {
    const { code, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [
        "eval",
        environment === ""
          ? 'await import("./main.ts"); Deno.exit(0);'
          : 'await import("./config.ts")',
      ],
      cwd: import.meta.dirname,
      env: {
        APP_ENV: environment,
        OTEL_DENO: "false",
        APP_ORIGIN: "http://127.0.0.1:1",
        UDIBO_ISSUER: "http://127.0.0.1:1",
        UDIBO_CLIENT_ID: "boot-test",
        UDIBO_CLIENT_SECRET: "boot-test-secret",
        UDIBO_WEBHOOK_SECRET: "",
      },
      stdout: "null",
      stderr: "piped",
    }).output();
    assertEquals(code, 1, `APP_ENV=${environment}`);
    assertStringIncludes(
      new TextDecoder().decode(stderr),
      "UDIBO_WEBHOOK_SECRET is not set",
    );
  }
});

Deno.test("hides developer diagnostics when APP_ENV is unset", async () => {
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      "eval",
      'Deno.env.delete("APP_ENV"); const { loader } = await import("./routes/main.ts"); console.log(JSON.stringify(loader({ request: new Request("http://127.0.0.1/") })));',
    ],
    cwd: import.meta.dirname,
    env: {
      APP_ENV: "",
      APP_ORIGIN: "http://127.0.0.1:1",
      UDIBO_ISSUER: "http://127.0.0.1:1",
      UDIBO_CLIENT_ID: "loader-test",
      UDIBO_CLIENT_SECRET: "loader-test-secret",
      UDIBO_WEBHOOK_SECRET: "whsec_bG9hZGVyLXRlc3Q",
      OTEL_DENO: "false",
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(code, 0, new TextDecoder().decode(stderr));
  assertEquals(JSON.parse(new TextDecoder().decode(stdout)), {
    hasSession: false,
    isDevelopment: false,
  });
});
