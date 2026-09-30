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
    await tenant.addUser({
      id: "trio",
      username: "trio",
      email: "trio@example.test",
    });
    tenant.addMember("org-d", "trio", { roles: ["member"] });
    await tenant.addUser({
      id: "quad",
      username: "quad",
      email: "quad@example.test",
    });
    tenant.addMember("org-d", "quad", { roles: ["member"] });
    tenant.defineOrganizationRole({ slug: "teammate", name: "Teammate" });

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

  const organizationsOf = async (userId: string) =>
    (await api(userId, "/organizations")).body.organizations as {
      id: string;
      name: string;
    }[];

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
    assertEquals(
      [removed.status, removed.body.code],
      [200, "higher_tier_offer_unswept"],
      "an admin can never check the owner slug, so an admin's removal always says the owner tier went unswept",
    );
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

  it("sweeps a pending offer when removing a person, so they cannot accept their way back in", async () => {
    const offered = await api("amy", "/organizations/org-d/invitations", {
      method: "POST",
      body: { email: "trio@example.test", role: "teammate" },
    });
    assertEquals(offered.status, 201);
    assertEquals(
      (offered.body.outcome as { status: string }).status,
      "membership",
      "an address with an account gets a pending membership row, which the roster never lists",
    );
    const before = await api("trio", "/offers");
    assertEquals((before.body.offers as unknown[]).length, 1);
    const offerId = (before.body.offers as { id: string }[])[0].id;
    const removed = await api("amy", "/organizations/org-d/members/trio", {
      method: "DELETE",
    });
    assertEquals(
      [removed.status, removed.body.code],
      [200, "higher_tier_offer_unswept"],
      "the teammate offer is swept below; the owner tier an admin cannot check is what the code names",
    );
    assertEquals(await rolesOf("amy", "org-d", "trio"), []);
    assertEquals(
      (await api("trio", "/offers")).body.offers,
      [],
      "the pending row went with the accepted ones; left behind, accepting it would rejoin them",
    );
    const accepted = await api("trio", `/offers/${offerId}/accept`, {
      method: "POST",
    });
    assertEquals(accepted.body.status, "invalid");
    assertEquals(await rolesOf("amy", "org-d", "trio"), []);
  });

  it("answers honestly when an admin removes a person holding a pending owner offer", async () => {
    const offered = await api("owen", "/organizations/org-d/invitations", {
      method: "POST",
      body: { email: "quad@example.test", role: "owner" },
    });
    assertEquals(offered.status, 201);
    const removed = await api("amy", "/organizations/org-d/members/quad", {
      method: "DELETE",
    });
    assertEquals(
      [removed.status, removed.body.code],
      [200, "higher_tier_offer_unswept"],
      "an admin is refused the owner slug whether or not an offer exists, so the relay says it could not sweep that tier rather than claiming a clean removal",
    );
    assertEquals(await rolesOf("amy", "org-d", "quad"), []);
    const offers = (await api("quad", "/offers")).body.offers as {
      id: string;
      roleName: string;
    }[];
    assertEquals(offers.map((offer) => offer.roleName), ["Owner"]);
    const accepted = await api("quad", `/offers/${offers[0].id}/accept`, {
      method: "POST",
    });
    assertEquals(
      accepted.body.status,
      "accepted",
      "the consequence the answer warns about: the offer still stands, and only an owner removing them closes it",
    );
    assertEquals(await rolesOf("amy", "org-d", "quad"), ["owner"]);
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
