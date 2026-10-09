/**
 * This app's own tests, run with `deno task test` against a fake tenant
 * from `@udibo/oauth2/testing`. They start the app as a subprocess configured
 * the way the README configures it, on a throwaway database created on
 * `DATABASE_URL`'s server, and drive its sign-in, its API and its webhook
 * consumer. The fake also models the organization API used by the demo.
 *
 * @module
 */

import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { Client } from "pg";

import { createFakeTenant, type FakeTenant } from "@udibo/oauth2/testing";

import { pageTitle, REALM } from "./brand.ts";
import { migrateDatabase } from "./db/migrate.ts";

const CLIENT = { id: "b2b-saas", secret: "b2b-saas-secret" };
const HOSTILE_USERNAME = `</script><img src=x onerror=alert(1)>"'&`;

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
  #accepting: Promise<void> | undefined;
  #port = 0;

  readonly origin = `http://127.0.0.1:${this.#listener.addr.port}`;

  /** Relays to `port` from now on; calling it again points the same origin at another process. */
  relayTo(port: number): void {
    this.#port = port;
    this.#accepting ??= (async () => {
      for await (const client of this.#listener) {
        this.#relays.push(this.#relay(client, this.#port));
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
  const echoed = (async () => {
    for await (const chunk of echo) {
      for (let written = 0; written < chunk.length;) {
        written += await Deno.stderr.write(chunk.subarray(written));
      }
    }
  })();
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

interface ProjectRow {
  id: string;
  organizationId: string;
  name: string;
}

async function projectRows(url: string): Promise<ProjectRow[]> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const result = await client.query(
      'SELECT id, organization_id AS "organizationId", name FROM projects ORDER BY id',
    );
    return result.rows;
  } finally {
    await client.end();
  }
}

async function removeProject(url: string, projectId: string): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("DELETE FROM projects WHERE id = $1", [projectId]);
  } finally {
    await client.end();
  }
}

async function insertProjects(url: string, rows: ProjectRow[]): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    for (const row of rows) {
      await client.query(
        "INSERT INTO projects (id, organization_id, name) VALUES ($1, $2, $3)",
        [row.id, row.organizationId, row.name],
      );
    }
  } finally {
    await client.end();
  }
}

/** A cookie jar that follows redirects itself, so each hop's cookies land. */
class Browser {
  #cookies = new Map<string, string>();

  cookie(name: string): string | undefined {
    return this.#cookies.get(name);
  }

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
  let appEnv: Record<string, string>;
  let heldOrigin: HeldOrigin;
  let appOrigin: string;
  const webhookKey = crypto.getRandomValues(new Uint8Array(32));
  const webhookSecret = `whsec_${base64url(webhookKey)}`;
  const sessionSecret = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const databaseName = `b2b_saas_test_${crypto.randomUUID().slice(0, 8)}`;
  /** Every access token the app has presented to the tenant for introspection. */
  const introspected = new Set<string>();
  /** The application role a manager of Org H grants and revokes. */
  let projectLeadId: string;

  /** Starts the app the way the README configures it, on an OS-assigned port. */
  async function startApp(
    env: Record<string, string>,
  ): Promise<
    { child: Deno.ChildProcess; port: number; echoed: Promise<void> }
  > {
    const child = new Deno.Command(Deno.execPath(), {
      args: ["run", "-P=serve", "--env-file", "main.ts"],
      cwd: import.meta.dirname,
      env: {
        ...env,
        DENO_SERVE_ADDRESS: "tcp:127.0.0.1:0",
        OTEL_DENO: "false",
      },
      stdout: "null",
      stderr: "piped",
    }).spawn();
    const listening = listeningPort(child, 30_000);
    return { child, port: await listening.port, echoed: listening.echoed };
  }

  /** Replaces the running app with one started from `env`, on the same origin and database. */
  async function restartApp(env: Record<string, string>): Promise<void> {
    await stop(app);
    await appStderr;
    const started = await startApp(env);
    app = started.child;
    appStderr = started.echoed;
    heldOrigin.relayTo(started.port);
  }

  async function setUp(): Promise<void> {
    tenantServer = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen() {} },
      async (request) => {
        if (new URL(request.url).pathname === "/api/oauth2/introspect") {
          const token = (await request.clone().formData()).get("token");
          if (typeof token === "string") introspected.add(token);
        }
        return tenant.fetch(request);
      },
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
    await tenant.addUser({
      id: "hostile",
      username: HOSTILE_USERNAME,
      permissions: ["projects:read"],
    });
    tenant.addOrganization({ id: "org-a", slug: "a", name: "Org A" });
    tenant.addOrganization({ id: "org-b", slug: "b", name: "Org B" });
    tenant.addOrganization({ id: "org-c", slug: "c", name: "Org C" });
    tenant.addMember("org-a", "ada", {
      roles: ["member"],
      permissions: ["projects:archive"],
    });
    tenant.addMember("org-b", "ada", { roles: ["member"] });
    tenant.addMember("org-a", "bob", { roles: ["member"] });
    tenant.addOrganization({ id: "org-d", slug: "d", name: "Org D" });
    tenant.addOrganization({ id: "org-e", slug: "e", name: "Org E" });
    await tenant.addUser({ id: "owen", username: "owen" });
    await tenant.addUser({ id: "amy", username: "amy" });
    await tenant.addUser({ id: "mel", username: "mel" });
    await tenant.addUser({ id: "dual", username: "dual" });
    for (const organizationId of ["org-d", "org-e"]) {
      tenant.addMember(organizationId, "owen", { roles: ["owner", "member"] });
      tenant.addMember(organizationId, "amy", { roles: ["admin"] });
      tenant.addMember(organizationId, "mel", { roles: ["member"] });
    }
    tenant.addMember("org-d", "dual", { roles: ["member", "admin"] });
    tenant.addMember("org-d", "amy", { roles: ["admin", "member"] });
    tenant.addOrganization({ id: "org-f", slug: "f", name: "Org F" });
    tenant.addOrganization({ id: "org-g", slug: "g", name: "Org G" });
    await tenant.addUser({
      id: "wren",
      username: "wren",
      permissions: ["projects:read"],
    });
    tenant.addMember("org-f", "wren", {
      roles: ["member"],
      permissions: ["projects:write"],
    });
    tenant.addMember("org-g", "wren", { roles: ["member"] });
    tenant.addOrganization({ id: "org-h", slug: "h", name: "Org H" });
    await tenant.addUser({
      id: "hana",
      username: "hana",
      name: "Hana",
      permissions: ["projects:read"],
    });
    await tenant.addUser({
      id: "milo",
      username: "milo",
      name: "Milo",
      permissions: ["projects:read"],
    });
    tenant.addMember("org-h", "hana", { roles: ["owner"] });
    tenant.addMember("org-h", "milo", { roles: ["member"] });
    projectLeadId = tenant.defineOrganizationRole({
      slug: "project-lead",
      name: "Project lead",
      permissions: ["projects:archive"],
    });

    const databaseUrl = new URL(Deno.env.get("DATABASE_URL")!);
    await onDatabaseServer(`CREATE DATABASE "${databaseName}"`);
    databaseUrl.pathname = `/${databaseName}`;
    await migrateDatabase(databaseUrl.href);
    await insertProjects(
      databaseUrl.href,
      ["org-a", "org-b", "org-c", "org-h"].flatMap((organizationId) =>
        ["Onboarding", "Roadmap"].map((name) => ({
          id: `${organizationId}-${name.toLowerCase()}`,
          organizationId,
          name,
        }))
      ),
    );

    appEnv = {
      APP_ENV: "",
      APP_ORIGIN: appOrigin,
      UDIBO_ISSUER: tenant.issuer,
      UDIBO_CLIENT_ID: CLIENT.id,
      UDIBO_CLIENT_SECRET: CLIENT.secret,
      UDIBO_WEBHOOK_SECRET: webhookSecret,
      SESSION_SECRET: sessionSecret,
      DATABASE_URL: databaseUrl.href,
    };
    const started = await startApp(appEnv);
    app = started.child;
    appStderr = started.echoed;
    heldOrigin.relayTo(started.port);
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
    options: { organizationId?: string; method?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const token = await tenant.issueAccessToken({
      clientId: CLIENT.id,
      userId,
      organizationId: options.organizationId,
    });
    const response = await fetch(`${appOrigin}/api${path}`, {
      method: options.method ?? "GET",
      headers: options.body === undefined
        ? { authorization: `Bearer ${token}` }
        : {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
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

  const schemeRelativeReturnTargets: Record<string, string> = {
    "a dot segment ahead of the second slash": "/.//evil.example/x",
    "a percent-encoded dot segment": "/%2e//evil.example",
    "a backslash standing in for the second slash": "/.\\/evil.example/x",
    "a backslash after the first slash": "/\\evil.example/x",
  };

  for (
    const [description, returnTo] of Object.entries(
      schemeRelativeReturnTargets,
    )
  ) {
    it(`never hands the person on to another host through ${description} in return_to`, async () => {
      const bare = await fetch(
        `${appOrigin}/invitation?return_to=${encodeURIComponent(returnTo)}`,
        { redirect: "manual" },
      );
      await bare.body?.cancel();
      assertEquals(
        [bare.status, bare.headers.get("location")],
        [302, "/"],
        "a browser reads a Location that starts with two slashes as another host, so a path that only reaches two slashes after normalization must be dropped like any other destination this app cannot vouch for",
      );

      const outcome = await fetch(
        `${appOrigin}/invitation?organization-invite=expired&return_to=${
          encodeURIComponent(returnTo)
        }`,
      );
      const html = await outcome.text();
      assertEquals(outcome.status, 200);
      assertFalse(
        html.includes("evil.example"),
        "the outcome page links onward to the destination, and a scheme-relative one would send the reader to another host",
      );
      assertStringIncludes(html, 'href="/"');
    });
  }

  it("still hands the person on to a path of this app, however it is spelled", async () => {
    const handedOn = async (returnTo: string): Promise<string | null> => {
      const response = await fetch(
        `${appOrigin}/invitation?return_to=${encodeURIComponent(returnTo)}`,
        { redirect: "manual" },
      );
      await response.body?.cancel();
      return response.headers.get("location");
    };
    assertEquals(
      await handedOn("/app/projects?view=active"),
      "/app/projects?view=active",
    );
    assertEquals(await handedOn("/app/./projects"), "/app/projects");
    assertEquals(
      await handedOn(`${appOrigin}/app/projects?joined=1`),
      "/app/projects?joined=1",
    );
    assertEquals(await handedOn("/invitation"), "/");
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
    const response = await api("ada", "/projects/org-c-roadmap/archive", {
      method: "POST",
    });
    assertEquals(response.status, 404);
  });

  it("creates a project in the organization the credential acts in, ignoring one named in the body", async () => {
    const created = await api("wren", "/projects", {
      organizationId: "org-f",
      method: "POST",
      body: { name: "  Launch  ", organizationId: "org-g" },
    });
    assertEquals(created.status, 201);
    const project = created.body.project as ProjectRow & { archived: boolean };
    assertEquals(
      {
        organizationId: project.organizationId,
        name: project.name,
        archived: project.archived,
      },
      { organizationId: "org-f", name: "Launch", archived: false },
    );
    const inF = await api("wren", "/projects", { organizationId: "org-f" });
    assertEquals(projectIds(inF.body), [project.id]);
    const inG = await api("wren", "/projects", { organizationId: "org-g" });
    assertEquals(projectIds(inG.body), []);
    const detail = await api("wren", `/projects/${project.id}`, {
      organizationId: "org-f",
    });
    assertEquals(detail.status, 200);
  });

  it("refuses to create a project without projects:write in the organization the credential acts in", async () => {
    const before = await projectRows(appEnv.DATABASE_URL);
    const elsewhere = await api("wren", "/projects", {
      organizationId: "org-g",
      method: "POST",
      body: { name: "Elsewhere", organizationId: "org-f" },
    });
    assertEquals(
      [elsewhere.status, elsewhere.body.code],
      [403, "project_create_forbidden"],
    );
    const reader = await api("ada", "/projects", {
      organizationId: "org-a",
      method: "POST",
      body: { name: "Reader" },
    });
    assertEquals(
      [reader.status, reader.body.code],
      [403, "project_create_forbidden"],
    );
    const unscoped = await api("wren", "/projects", {
      method: "POST",
      body: { name: "Nowhere", organizationId: "org-f" },
    });
    assertEquals(
      [unscoped.status, unscoped.body.code],
      [400, "organization_required"],
    );
    assertEquals(await projectRows(appEnv.DATABASE_URL), before);
    assertEquals(
      [
        (await api("wren", "/projects", { organizationId: "org-f" })).body
          .canCreate,
        (await api("wren", "/projects", { organizationId: "org-g" })).body
          .canCreate,
        (await api("wren", "/projects")).body.canCreate,
        (await api("ada", "/projects", { organizationId: "org-a" })).body
          .canCreate,
      ],
      [true, false, false, false],
    );
  });

  it("refuses a project without a usable name, and stores nothing", async () => {
    const before = await projectRows(appEnv.DATABASE_URL);
    const cases: [unknown, string][] = [
      [{}, "missing"],
      [{ name: "   " }, "missing"],
      [{ name: "\u200b" }, "hidden_characters"],
      [{ name: "\u3164" }, "missing"],
      [{ name: "\u0301" }, "missing"],
      [{ name: "a\u0000b" }, "hidden_characters"],
      [{ name: "line1\nline2" }, "hidden_characters"],
      [{ name: "Launch\u202e" }, "hidden_characters"],
      [{ name: "Launch\u2066x\u2069" }, "hidden_characters"],
      [{ name: "Launch\u2028plan" }, "hidden_characters"],
      [{ name: "Launch\ud800" }, "hidden_characters"],
      [{ name: "x".repeat(101) }, "too_long"],
      [{ name: "\u{1F600}".repeat(51) }, "too_long"],
    ];
    const answers = [];
    for (const [body] of cases) {
      const refused = await api("wren", "/projects", {
        organizationId: "org-f",
        method: "POST",
        body,
      });
      answers.push([refused.status, refused.body.code, refused.body.reason]);
    }
    assertEquals(
      answers,
      cases.map(([, reason]) => [400, "invalid_project_name", reason]),
    );
    assertEquals(await projectRows(appEnv.DATABASE_URL), before);
    for (const name of ["x".repeat(100), "\u{1F600}".repeat(50), "Café"]) {
      const accepted = await api("wren", "/projects", {
        organizationId: "org-f",
        method: "POST",
        body: { name },
      });
      assertEquals(accepted.status, 201, name);
      await removeProject(
        appEnv.DATABASE_URL,
        (accepted.body.project as ProjectRow).id,
      );
    }
  });

  it("lists no projects on an empty database however often it is read, and writes no rows", async () => {
    const emptyName = `${databaseName}_empty`;
    const emptyUrl = new URL(appEnv.DATABASE_URL);
    emptyUrl.pathname = `/${emptyName}`;
    await onDatabaseServer(`CREATE DATABASE "${emptyName}"`);
    try {
      await migrateDatabase(emptyUrl.href);
      await restartApp({ ...appEnv, DATABASE_URL: emptyUrl.href });
      for (let read = 0; read < 2; read++) {
        const everywhere = await api("ada", "/projects");
        assertEquals([everywhere.status, everywhere.body.projects], [200, []]);
        const inA = await api("ada", "/projects", { organizationId: "org-a" });
        assertEquals([inA.status, inA.body.projects], [200, []]);
      }
      assertEquals(await projectRows(emptyUrl.href), []);
    } finally {
      await restartApp(appEnv);
      await onDatabaseServer(
        `DROP DATABASE IF EXISTS "${emptyName}" WITH (FORCE)`,
      );
    }
  });

  const organizationsOf = async (userId: string) =>
    (await api(userId, "/organizations")).body.organizations as {
      id: string;
      name: string;
    }[];

  it("refuses an organization name with hidden characters before asking the tenant", async () => {
    const before = await organizationsOf("wren");
    const created = await api("wren", "/organizations", {
      method: "POST",
      body: { name: "Acme\u202e", slug: "hidden-acme" },
    });
    assertEquals(
      [created.status, created.body.code, created.body.reason],
      [400, "invalid_organization_name", "hidden_characters"],
    );
    assertEquals(await organizationsOf("wren"), before);
    const renamed = await api("amy", "/organizations/org-d", {
      method: "PATCH",
      body: { name: "\u200b" },
    });
    assertEquals(
      [renamed.status, renamed.body.code, renamed.body.reason],
      [400, "invalid_organization_name", "hidden_characters"],
    );
  });

  it("lets a manager rename the organization, and answers a plain member as for one that does not exist", async () => {
    const renamed = await api("amy", "/organizations/org-d", {
      method: "PATCH",
      body: { name: "Org Delta" },
    });
    assertEquals(renamed.status, 200);
    assertEquals(
      (renamed.body.organization as { name: string }).name,
      "Org Delta",
    );
    const refused = await api("mel", "/organizations/org-d", {
      method: "PATCH",
      body: { name: "Mine now" },
    });
    const unknown = await api("mel", "/organizations/org-nope", {
      method: "PATCH",
      body: { name: "Mine now" },
    });
    assertEquals([refused.status, unknown.status], [404, 404]);
    assertEquals(refused.body, unknown.body);
    assertEquals(
      (await organizationsOf("mel")).find((o) => o.id === "org-d")?.name,
      "Org Delta",
      "the rename reached the tenant, and a member's own listing shows it",
    );
  });

  it("deletes an organization only for its owner", async () => {
    const asAdmin = await api("amy", "/organizations/org-e", {
      method: "DELETE",
    });
    assertEquals(asAdmin.status, 403);
    assertStringIncludes(asAdmin.body.detail as string, "owner");
    assert(
      (await organizationsOf("owen")).some((o) => o.id === "org-e"),
      "the refused delete wrote nothing",
    );
    const asOwner = await api("owen", "/organizations/org-e", {
      method: "DELETE",
    });
    assertEquals(asOwner.status, 204);
    assert(!(await organizationsOf("owen")).some((o) => o.id === "org-e"));
  });

  it("lists the invitation vocabulary to managers only", async () => {
    const asManager = await api("amy", "/organizations/org-d/member-roles");
    assertEquals(asManager.status, 200);
    assert(
      (asManager.body.roles as { slug: string }[]).some((role) =>
        role.slug === "member"
      ),
    );
    const asMember = await api("mel", "/organizations/org-d/member-roles");
    assertEquals(asMember.status, 404);
    assertEquals(asMember.body.error, "refused_by_tenant");
  });

  const heldBy = async (userId: string) => {
    const held = await api(
      "hana",
      `/organizations/org-h/members/${userId}/roles`,
    );
    assertEquals(held.status, 200);
    return (held.body.roles as { id: string | null; name: string }[]).map((
      role,
    ) => ({ id: role.id, name: role.name }));
  };

  const archivesInOrgH = async () =>
    (await api("milo", "/projects/org-h-roadmap/archive", {
      method: "POST",
    })).status;

  it("grants an application role the way the App access screen does, and archive is allowed in that organization from then on", async () => {
    const options = await api("hana", "/organizations/org-h/member-roles");
    const lead = (options.body.roles as { id?: string; slug: string }[]).find(
      (role) => role.slug === "project-lead",
    );
    assertEquals(
      lead?.id,
      projectLeadId,
      "the screen picks the role by the id member-roles lists",
    );
    assertEquals(await heldBy("milo"), []);
    assertEquals(await archivesInOrgH(), 403);
    const granted = await api(
      "hana",
      "/organizations/org-h/members/milo/roles",
      {
        method: "POST",
        body: { roleId: lead?.id },
      },
    );
    assertEquals(granted.status, 201);
    assertEquals(
      await heldBy("milo"),
      [{ id: projectLeadId, name: "Project lead" }],
      "the member's roles list the grant, which is what the screen shows after it",
    );
    assertEquals(
      await archivesInOrgH(),
      200,
      "the tenant answers the archive check live, so the role counts on the next request",
    );
  });

  it("revokes an application role from the App access screen, and archive is refused again", async () => {
    const path = `/organizations/org-h/members/milo/roles/${projectLeadId}`;
    assertEquals(await heldBy("milo"), [{
      id: projectLeadId,
      name: "Project lead",
    }]);
    assertEquals((await api("hana", path, { method: "DELETE" })).status, 204);
    assertEquals(await heldBy("milo"), []);
    assertEquals(await archivesInOrgH(), 403);
    const again = await api("hana", path, { method: "DELETE" });
    assertEquals(
      [again.status, again.body.error],
      [404, "refused_by_tenant"],
      "a role the member no longer holds is the tenant's refusal to hand back, not a second success",
    );
  });

  it("refuses App access reads and writes to a plain member exactly as for an organization that does not exist", async () => {
    const grantPath = "/organizations/org-h/members/hana/roles";
    const reads = await api("milo", grantPath);
    const unknown = await api(
      "milo",
      "/organizations/org-nope/members/hana/roles",
    );
    assertEquals([reads.status, unknown.status], [404, 404]);
    assertEquals(reads.body, unknown.body);
    const grant = await api("milo", "/organizations/org-h/members/milo/roles", {
      method: "POST",
      body: { roleId: projectLeadId },
    });
    assertEquals([grant.status, grant.body.error], [404, "refused_by_tenant"]);
    assertEquals(
      await heldBy("milo"),
      [],
      "the refused grant wrote nothing: belonging to an organization is not managing it",
    );
    assertEquals(
      (await api("hana", "/organizations/org-h/members/hana/roles", {
        method: "POST",
        body: { roleId: projectLeadId },
      })).status,
      201,
    );
    const revoke = await api(
      "milo",
      `/organizations/org-h/members/hana/roles/${projectLeadId}`,
      { method: "DELETE" },
    );
    assertEquals([revoke.status, revoke.body.error], [
      404,
      "refused_by_tenant",
    ]);
    assertEquals(
      await heldBy("hana"),
      [{ id: projectLeadId, name: "Project lead" }],
      "the refused revoke took nothing away",
    );
  });

  it("withdraws an open invitation, and a plain member can neither list nor withdraw one", async () => {
    const invited = await api("amy", "/organizations/org-d/invitations", {
      method: "POST",
      body: { email: "pending@example.test", role: "member" },
    });
    assertEquals(invited.status, 201);
    const listed = await api("amy", "/organizations/org-d/invitations");
    assertEquals(listed.status, 200);
    const invitation =
      (listed.body.invitations as { id: string; email: string }[]).find((
        entry,
      ) => entry.email === "pending@example.test");
    assert(invitation, "the invitation just sent is listed as open");
    const path = `/organizations/org-d/invitations/${invitation.id}`;
    assertEquals(
      (await api("mel", "/organizations/org-d/invitations")).status,
      404,
    );
    assertEquals((await api("mel", path, { method: "DELETE" })).status, 404);
    assertEquals((await api("amy", path, { method: "DELETE" })).status, 204);
    const after = await api("amy", "/organizations/org-d/invitations");
    assert(
      !(after.body.invitations as { id: string }[]).some((entry) =>
        entry.id === invitation.id
      ),
      "a withdrawn invitation is no longer open",
    );
    assertEquals((await api("amy", path, { method: "DELETE" })).status, 404);
  });

  const rolesOf = async (
    viewer: string,
    organizationId: string,
    userId: string,
  ) =>
    ((await api(viewer, `/organizations/${organizationId}/members`)).body
      .members as { userId: string; role: string }[])
      .filter((member) => member.userId === userId)
      .map((member) => member.role)
      .sort();

  it("removes a person by revoking every membership row they hold", async () => {
    assertEquals(await rolesOf("amy", "org-d", "dual"), ["admin", "member"]);
    const removed = await api("amy", "/organizations/org-d/members/dual", {
      method: "DELETE",
    });
    assertEquals(removed.status, 204);
    assertEquals(
      await rolesOf("amy", "org-d", "dual"),
      [],
      "one row per role, and any row left keeps them a member — so Remove must take every row",
    );
    assertEquals(
      (await api("dual", "/organizations/org-d/members")).status,
      404,
    );
    assertEquals(
      (await api("amy", "/organizations/org-d/members/dual", {
        method: "DELETE",
      })).status,
      404,
    );
  });

  it("refuses a manager removing themself, leaving every row they hold intact", async () => {
    assertEquals(await rolesOf("amy", "org-d", "amy"), ["admin", "member"]);
    const refused = await api("amy", "/organizations/org-d/members/amy", {
      method: "DELETE",
    });
    assertEquals(refused.status, 400);
    assertEquals(refused.body.code, "self_removal");
    assertEquals(
      await rolesOf("amy", "org-d", "amy"),
      ["admin", "member"],
      "revoking the row they manage with first would strand the rest, so nothing is touched",
    );
  });

  it("stops at an owner row an admin may not revoke, leaving the person whole", async () => {
    assertEquals(await rolesOf("amy", "org-d", "owen"), ["member", "owner"]);
    const refused = await api("amy", "/organizations/org-d/members/owen", {
      method: "DELETE",
    });
    assertEquals(refused.status, 403);
    assertEquals(
      await rolesOf("amy", "org-d", "owen"),
      ["member", "owner"],
      "owner rows go first, so the refusal happens before any other row is revoked",
    );
    assertEquals(
      (await api("mel", "/organizations/org-d/members/owen", {
        method: "DELETE",
      })).status,
      404,
    );
  });

  it("encodes every path segment it forwards, so a crafted id cannot reach another tenant verb", async () => {
    const asRole = await api(
      "amy",
      "/organizations/org-d/members/mel/member%3Fx",
      {
        method: "DELETE",
      },
    );
    assertEquals(
      asRole.status,
      404,
      "unencoded, `member?x` would become a query string and the tenant would revoke mel's member row",
    );
    assertEquals(await rolesOf("amy", "org-d", "mel"), ["member"]);
    const asOrganization = await api("amy", "/organizations/org-d%3Fx", {
      method: "PATCH",
      body: { name: "Hijacked" },
    });
    assertEquals(asOrganization.status, 404);
    assertEquals(
      (await organizationsOf("amy")).find((o) => o.id === "org-d")?.name,
      "Org Delta",
      "unencoded, `org-d?x` would address org-d itself and rename it",
    );
  });

  it("lists only unaccepted invitations, so an accepted one leaves the list", async () => {
    const invited = await api("amy", "/organizations/org-d/invitations", {
      method: "POST",
      body: { email: "later@example.test", role: "member" },
    });
    assertEquals(invited.status, 201);
    const invitationId =
      (invited.body.outcome as { invitation: { id: string } }).invitation.id;
    await tenant.addUser({
      id: "later",
      username: "later",
      email: "later@example.test",
    });
    const offers = await api("later", "/offers");
    assertEquals(
      (offers.body.offers as { id: string }[]).map((offer) => offer.id),
      [invitationId],
    );
    const accepted = await api("later", `/offers/${invitationId}/accept`, {
      method: "POST",
    });
    assertEquals(accepted.body.status, "accepted");
    const listed = await api("amy", "/organizations/org-d/invitations");
    assertFalse(
      (listed.body.invitations as { id: string }[]).some((entry) =>
        entry.id === invitationId
      ),
      "an accepted invitation is spent; listing it as open would offer a withdrawal of nothing",
    );
  });

  it("removes a member, who then reads the organization as one that does not exist", async () => {
    assertEquals(
      (await api("mel", "/organizations/org-d/members")).status,
      200,
    );
    assertEquals(
      (await api("mel", "/organizations/org-d/members/owen/owner", {
        method: "DELETE",
      })).status,
      404,
    );
    assertEquals(
      (await api("amy", "/organizations/org-d/members/mel/member", {
        method: "DELETE",
      })).status,
      204,
    );
    assertEquals(
      (await api("mel", "/organizations/org-d/members")).status,
      404,
    );
    const roster = await api("amy", "/organizations/org-d/members");
    assert(
      !(roster.body.members as { userId: string }[]).some((member) =>
        member.userId === "mel"
      ),
    );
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

  const SESSION_COOKIE = "oauth2_session";

  async function signedIn(userId: string, organizationId?: string) {
    tenant.signInAs(userId, organizationId ? { organizationId } : {});
    const browser = new Browser();
    const landed = await browser.follow(`${appOrigin}/auth/login`);
    await landed.body?.cancel();
    assert(browser.cookie(SESSION_COOKIE), "sign-in set the session cookie");
    return browser;
  }

  async function sessionOf(
    browser: Browser,
    origin = appOrigin,
  ): Promise<{ isAuthenticated: boolean; user?: { sub: string } }> {
    const response = await browser.fetch(`${origin}/auth/session`, {
      headers: { "x-csrf": "1" },
    });
    return await response.json();
  }

  async function sessionWithCookie(
    value: string,
  ): Promise<{ isAuthenticated: boolean }> {
    const response = await fetch(`${appOrigin}/auth/session`, {
      headers: { "x-csrf": "1", cookie: `${SESSION_COOKIE}=${value}` },
    });
    return await response.json();
  }

  async function signOut(browser: Browser, origin = appOrigin): Promise<void> {
    const response = await browser.fetch(`${origin}/auth/logout`, {
      headers: { "sec-fetch-site": "same-origin" },
    });
    await response.body?.cancel();
    assertEquals(response.status, 302);
  }

  async function sessionRows(): Promise<Record<string, unknown>[]> {
    const client = new Client({ connectionString: appEnv.DATABASE_URL });
    await client.connect();
    try {
      return (await client.query("SELECT * FROM sessions")).rows;
    } finally {
      await client.end();
    }
  }

  it("keeps the cookie value and the tokens out of the sessions table in the clear", async () => {
    const browser = await signedIn("ada", "org-a");
    const projects = await browser.fetch(`${appOrigin}/api/projects`, {
      headers: { "x-csrf": "1" },
    });
    await projects.body?.cancel();
    assertEquals(projects.status, 200);
    assert(introspected.size > 0, "the app introspected the session's token");

    const rows = await sessionRows();
    assert(rows.length > 0, "the sign-in wrote a session row");
    for (const row of rows) {
      assertEquals(
        Object.keys(row).sort(),
        ["data", "expires_at", "id"],
        "no column holds a token or a claim on its own",
      );
      assert(
        /^[A-Za-z0-9_-]+$/.test(String(row.data)),
        "the session data is one sealed value",
      );
    }
    const stored = JSON.stringify(rows);
    assertFalse(stored.includes(browser.cookie(SESSION_COOKIE)!));
    for (const token of introspected) {
      assertFalse(stored.includes(token), "an access token is stored as is");
    }
    assertFalse(stored.includes("accessToken"));
  });

  it("ends the session on the server at sign-out, so the old cookie value reads as signed out", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const before = (await sessionRows()).length;
    assertEquals((await sessionWithCookie(cookie)).isAuthenticated, true);

    await signOut(browser);

    assertEquals((await sessionWithCookie(cookie)).isAuthenticated, false);
    assertEquals((await sessionRows()).length, before - 1);
  });

  async function page(
    path: string,
    cookie?: string,
  ): Promise<{ response: Response; html: string }> {
    const response = await fetch(`${appOrigin}${path}`, {
      headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
      redirect: "manual",
    });
    return { response, html: await response.text() };
  }

  function assertSignedInShell(html: string, name: string): void {
    assertStringIncludes(html, '<nav aria-label="Primary"');
    assertStringIncludes(html, 'aria-label="Your account"');
    assertStringIncludes(html, `<span class="min-w-0 truncate">${name}</span>`);
    assertFalse(html.includes("Your session ended"));
  }

  function assertSessionEnded(html: string): void {
    assertStringIncludes(html, "Your session ended</h1>");
    assertStringIncludes(html, 'href="/auth/login?return_to=');
    assertEquals(html.match(/<h1[\s>]/g)?.length, 1);
    assertFalse(html.includes('aria-label="Your account"'));
    assertFalse(html.includes('<nav aria-label="Primary"'));
  }

  it("renders the signed-in shell on the server for a live session, with the person's name", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    for (
      const path of [
        "/app/projects",
        "/app/projects/org-a-roadmap",
        "/app/settings/members",
        "/app/activity",
      ]
    ) {
      const { response, html } = await page(path, cookie);
      assertEquals(response.status, 200, path);
      assertSignedInShell(html, "ada");
    }
  });

  it("sends a document built from a person's session with a private, no-store policy", async () => {
    const browser = await signedIn("ada", "org-a");
    const { response } = await page(
      "/app/projects",
      browser.cookie(SESSION_COOKIE),
    );
    assertEquals(response.headers.get("cache-control"), "private, no-store");
  });

  it("marks a redirect, a not-found page and a data request private and no-store as well", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const policy = "private, no-store";

    const redirect = await page("/", cookie);
    assertEquals(redirect.response.status, 302);
    assertEquals(redirect.response.headers.get("cache-control"), policy);

    const guard = await page("/app/projects");
    assertEquals(guard.response.status, 302);
    assertEquals(guard.response.headers.get("cache-control"), policy);

    const missing = await page("/nope", cookie);
    assertStringIncludes(missing.html, "Page not found");
    assertEquals(missing.response.headers.get("cache-control"), policy);

    const data = await fetch(`${appOrigin}/app/projects`, {
      headers: {
        cookie: `${SESSION_COOKIE}=${cookie}`,
        "x-juniper-route-id": "/",
      },
    });
    const body = await data.text();
    assertEquals(data.status, 200);
    assertEquals(data.headers.get("cache-control"), policy);
    assertStringIncludes(body, "ada");
    assertFalse(body.includes(cookie));
  });

  it("keeps the organization-switch and sign-in outcomes on the redirect into the workspace", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    for (
      const outcome of ["organization-switch=unavailable", "sign-in=failed"]
    ) {
      const { response } = await page(`/?${outcome}`, cookie);
      assertEquals(response.status, 302);
      assertEquals(
        response.headers.get("location"),
        `/app/projects?${outcome}`,
      );
      const landed = await page(`/app/projects?${outcome}`, cookie);
      assertSignedInShell(landed.html, "ada");
      assertStringIncludes(landed.html, "That sign-in did not complete");
    }
  });

  it("renders a path that looks like a file as a page, with the person's shell", async () => {
    const browser = await signedIn("ada", "org-a");
    const { response, html } = await page(
      "/app/projects/x.y",
      browser.cookie(SESSION_COOKIE),
    );
    assertEquals(response.status, 200);
    assertSignedInShell(html, "ada");
    assertEquals(response.headers.get("cache-control"), "private, no-store");
  });

  it("leaves static files, health checks, built assets and the API out of the page policy", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = `${SESSION_COOKIE}=${browser.cookie(SESSION_COOKIE)}`;
    for (
      const path of [
        "/favicon.svg",
        "/healthz",
        "/build/main.css",
        "/api/organizations",
      ]
    ) {
      const response = await fetch(`${appOrigin}${path}`, {
        headers: { cookie },
      });
      await response.body?.cancel();
      assert(
        response.headers.get("cache-control") !== "private, no-store",
        path,
      );
    }
  });

  it("decides what is a page from the decoded path, as routing does", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const api = await page("/%61pi/organizations", cookie);
    assertEquals(api.response.status, 403, "the request reached the API");
    assert(api.response.headers.get("cache-control") !== "private, no-store");
    const file = await fetch(`${appOrigin}/%66avicon.svg`, {
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    await file.body?.cancel();
    assertEquals(file.status, 200);
    assert(file.headers.get("cache-control") !== "private, no-store");
  });

  it("escapes a username that carries markup, in the shell and in the data the page hydrates from", async () => {
    const browser = await signedIn("hostile");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    for (const path of ["/app/projects", "/app/settings/members"]) {
      const { html } = await page(path, cookie);
      assertSignedInShell(html, escapedHtml(HOSTILE_USERNAME));
      assertFalse(html.includes("<img"), "markup from the name is live");
      assertStringIncludes(
        html,
        "\\u003c/script>\\u003cimg src=x onerror=alert(1)>",
        "the hydration data carries the name with its angle brackets escaped",
      );
      assertEquals(
        html.match(/<\/script>/g)?.length,
        html.match(/<script/g)?.length,
        "the name closed a script element early",
      );
    }
  });

  it("keeps every credential, and the session's copy of the entitlements, out of the HTML it renders for a signed-in person", async () => {
    const known = new Set(introspected);
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const sessionTokens = [...introspected].filter((token) =>
      !known.has(token)
    );
    assert(sessionTokens.length > 0, "the session's access token was read");

    for (const path of ["/app/projects", "/app/settings/members"]) {
      const { html } = await page(path, cookie);
      assertSignedInShell(html, "ada");
      assertFalse(html.includes(cookie), "the session cookie value");
      for (const token of sessionTokens) {
        assertFalse(html.includes(token), "the session's access token");
      }
      for (
        const field of [
          "accessToken",
          "refreshToken",
          "idToken",
          "permissions",
          "projects:archive",
        ]
      ) {
        assertFalse(html.includes(field), field);
      }
    }
  });

  it("hands the page the organization the session acts in, by id and nothing more about it", async () => {
    const browser = await signedIn("ada", "org-a");
    const { html } = await page(
      "/app/projects",
      browser.cookie(SESSION_COOKIE),
    );
    assertStringIncludes(html, '"organizationId":"org-a"');
    assertFalse(html.includes("organizationSlug"));
    assertFalse(html.includes("Org A"), "the name comes from /api after load");
  });

  it("renders the session-ended page, not the signed-in shell, once the session's row is destroyed", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    assertSignedInShell((await page("/app/projects", cookie)).html, "ada");

    await signOut(browser);

    const { response, html } = await page("/app/projects", cookie);
    assertEquals(response.status, 200);
    assertSessionEnded(html);
    assertSessionEnded((await page("/app/settings/members", cookie)).html);
  });

  it("renders the session-ended page for a cookie that names no session", async () => {
    const { response, html } = await page("/app/projects", "not-a-session");
    assertEquals(response.status, 200);
    assertSessionEnded(html);
  });

  it("reads a session past its maximum age as signed out", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    assertSignedInShell((await page("/app/projects", cookie)).html, "ada");

    const client = new Client({ connectionString: appEnv.DATABASE_URL });
    await client.connect();
    try {
      await client.query(
        "UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE id = encode(sha256(convert_to($1, 'UTF8')), 'hex')",
        [cookie],
      );
    } finally {
      await client.end();
    }

    assertSessionEnded((await page("/app/projects", cookie)).html);
  });

  it("renders the landing page signed out for a visitor with no cookie, and sends a live session to the workspace", async () => {
    const { html } = await page("/");
    assertStringIncludes(html, "Plan and track projects with your team.");
    assertFalse(html.includes('aria-label="Your account"'));

    const browser = await signedIn("ada", "org-a");
    const { response } = await page("/", browser.cookie(SESSION_COOKIE));
    assertEquals(response.status, 302);
    assertEquals(response.headers.get("location"), "/app/projects");
  });

  it("answers the same cookie from a second app process on the same database", async () => {
    const browser = await signedIn("ada", "org-a");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const second = await startApp(appEnv);
    const secondOrigin = `http://127.0.0.1:${second.port}`;
    try {
      const session = await sessionOf(browser, secondOrigin);
      assertEquals(session.isAuthenticated, true);
      assertEquals(session.user?.sub, "ada");

      await signOut(browser, secondOrigin);
      assertEquals(
        (await sessionWithCookie(cookie)).isAuthenticated,
        false,
        "a sign-out on one process ends the session for the other",
      );
    } finally {
      await stop(second.child);
      await second.echoed;
    }
  });

  it("keeps a person signed in across a restart of the app", async () => {
    const browser = await signedIn("ada", "org-a");
    await restartApp(appEnv);
    const session = await sessionOf(browser);
    assertEquals(session.isAuthenticated, true);
    assertEquals(session.user?.sub, "ada");
    const projects = await browser.fetch(`${appOrigin}/api/projects`, {
      headers: { "x-csrf": "1" },
    });
    await projects.body?.cancel();
    assertEquals(projects.status, 200);
  });

  it("keeps sessions readable across a secret rotation, and seals new ones under the new secret", async () => {
    const earlier = await signedIn("ada", "org-a");
    const replacement = base64url(crypto.getRandomValues(new Uint8Array(32)));
    try {
      await restartApp({
        ...appEnv,
        SESSION_SECRET: `${replacement},${sessionSecret}`,
      });
      assertEquals(
        (await sessionOf(earlier)).isAuthenticated,
        true,
        "a session sealed under the previous secret still reads while it is listed",
      );
      const later = await signedIn("bob", "org-a");

      await restartApp({ ...appEnv, SESSION_SECRET: replacement });
      assertEquals(
        (await sessionOf(later)).isAuthenticated,
        true,
        "a session created during the rotation was sealed under the new secret",
      );
      assertEquals(
        (await sessionOf(earlier)).isAuthenticated,
        false,
        "dropping the previous secret ends what was sealed under it",
      );
    } finally {
      await restartApp(appEnv);
    }
  });
});

Deno.test("refuses app startup without a usable SESSION_SECRET, naming it", async () => {
  const cases = [
    ["", "SESSION_SECRET is not set"],
    ["too-short", "SESSION_SECRET entries must each have at least 32 bytes"],
    ["x".repeat(31), "SESSION_SECRET entries must each have at least 32 bytes"],
    [
      "a-valid-session-secret-of-32-bytes-or-more,",
      "SESSION_SECRET is a comma-separated list",
    ],
    ["x".repeat(32), ""],
  ];
  for (const [configured, message] of cases) {
    const { code, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [
        "eval",
        configured === ""
          ? 'await import("./main.ts"); Deno.exit(0);'
          : 'await import("./config.ts")',
      ],
      cwd: import.meta.dirname,
      env: {
        APP_ENV: "",
        OTEL_DENO: "false",
        APP_ORIGIN: "http://127.0.0.1:1",
        UDIBO_ISSUER: "http://127.0.0.1:1",
        UDIBO_CLIENT_ID: "boot-test",
        UDIBO_CLIENT_SECRET: "boot-test-secret",
        UDIBO_WEBHOOK_SECRET: "whsec_Ym9vdC10ZXN0",
        DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
        SESSION_SECRET: configured,
      },
      stdout: "null",
      stderr: "piped",
    }).output();
    const diagnostic = new TextDecoder().decode(stderr);
    assertEquals(code, message ? 1 : 0, `SESSION_SECRET=${configured}`);
    assertStringIncludes(diagnostic, message);
  }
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
      SESSION_SECRET: "webhook-test-session-secret-of-32-bytes-or-more",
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
        SESSION_SECRET: "boot-test-session-secret-of-32-bytes-or-more",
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
      'Deno.env.delete("APP_ENV"); const { loader } = await import("./routes/main.ts"); const { RouterContextProvider } = await import("react-router"); console.log(JSON.stringify(loader({ request: new Request("http://127.0.0.1/"), context: new RouterContextProvider() })));',
    ],
    cwd: import.meta.dirname,
    env: {
      APP_ENV: "",
      APP_ORIGIN: "http://127.0.0.1:1",
      UDIBO_ISSUER: "http://127.0.0.1:1",
      UDIBO_CLIENT_ID: "loader-test",
      UDIBO_CLIENT_SECRET: "loader-test-secret",
      UDIBO_WEBHOOK_SECRET: "whsec_bG9hZGVyLXRlc3Q",
      SESSION_SECRET: "loader-test-session-secret-of-32-bytes-or-more",
      OTEL_DENO: "false",
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(code, 0, new TextDecoder().decode(stderr));
  assertEquals(JSON.parse(new TextDecoder().decode(stdout)), {
    session: {
      isAuthenticated: false,
      user: null,
      sessionExpiresIn: null,
      logoutUrl: null,
    },
    isDevelopment: false,
  });
});
