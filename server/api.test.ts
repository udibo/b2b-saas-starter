import { strictEqual } from "node:assert";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createServerApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { projectStore } from "./data/projects.ts";
import { connect } from "./db/client.ts";
import type {
  AcceptOutcome,
  HeldRole,
  InviteOutcome,
  OrganizationInvitation,
  RoleAssignment,
} from "./tenant-api.ts";

const ISSUER = "https://tenant.example.com";
const APP_ORIGIN = "https://app.example.com";
const AUTHORIZATION = "Bearer workspace-token";
const db = connect(inject("templateDatabaseUrl"));
const projects = projectStore(db);
const WEBHOOK_KEY = randomBytes(32);
const config = readConfig({
  APP_ENV: "test",
  APP_ORIGIN,
  UDIBO_ISSUER: ISSUER,
  UDIBO_CLIENT_ID: "workspace",
  UDIBO_CLIENT_SECRET: "secret",
  UDIBO_WEBHOOK_SECRET: "whsec_" + WEBHOOK_KEY.toString("base64url"),
  SESSION_SECRET: "s".repeat(32),
  DATABASE_URL: "postgres://unused",
});
const log = { request() {}, error() {} };
const { app } = createServerApp(config, db, log);

const tenantRequests: {
  method: string;
  target: string;
  authorization: string | null;
  body: unknown;
}[] = [];
let claims: Record<string, unknown>;
let replies: Response[];

beforeEach(() => {
  claims = { sub: "person", permissions: [], org_id: "acme" };
  replies = [];
  tenantRequests.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    strictEqual(url.origin, ISSUER);
    if (url.pathname === "/api/oauth2/introspect") {
      strictEqual(req.method, "POST");
      strictEqual((await req.formData()).get("token"), "workspace-token");
      return Response.json({
        active: true,
        token_type: "bearer",
        client_id: "workspace",
        ...claims,
      });
    }
    const text = await req.text();
    strictEqual(req.headers.get("content-type"), text ? "application/json" : null);
    tenantRequests.push({
      method: req.method,
      target: url.pathname + url.search,
      authorization: req.headers.get("authorization"),
      body: text ? JSON.parse(text) : null,
    });
    const reply = replies.shift();
    if (!reply) throw new Error(`Unexpected tenant request: ${req.method} ${url.pathname}`);
    return reply;
  });
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await db.$client.end();
});

function request(method: string, path: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    app.request(`${APP_ORIGIN}/api${path}`, {
      method,
      headers: { authorization: AUTHORIZATION, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

const organization = { id: "acme", name: "Acme", slug: "acme" };
const member = {
  id: "grant",
  userId: "someone",
  role: "owner",
  name: "Person",
  email: null,
  acceptedAt: "2026-01-01",
};
const role = { id: "role-1", slug: "editor", name: "Editor" };
const heldRole = {
  ...role,
  organizationId: organization.id,
  builtInRole: null,
  permissions: ["projects:write"],
} satisfies HeldRole;
const assignment = {
  id: "assignment-1",
  subjectId: member.userId,
  roleId: role.id,
  builtInRole: null,
  scopeType: "organization",
  scopeId: organization.id,
} satisfies RoleAssignment;
const invitation = {
  id: "invitation-1",
  email: "a@example.com",
  role: "member",
  acceptedAt: null,
  expiresAt: "2026-11-25T00:00:00.000Z",
} satisfies OrganizationInvitation;
const invited = {
  status: "invitation",
  invitation: { id: invitation.id, role: invitation.role },
} satisfies InviteOutcome;
const membershipOffered = {
  status: "membership",
  membership: { id: member.id, role: member.role },
} satisfies InviteOutcome;

const acceptedOffer = {
  status: "accepted",
  membership: { id: "grant", organizationId: organization.id, role: "member" },
} satisfies AcceptOutcome;

function page(data: unknown[], next?: string) {
  return { data, cursors: { prev: null, next: next ?? null }, hasMore: next !== undefined };
}

interface RelayCase {
  method: string;
  path: string;
  tenantPath?: string;
  body?: unknown;
  sent?: unknown;
  reply?: unknown;
  status: number;
  answer?: unknown;
}
const relays: RelayCase[] = [
  {
    method: "POST",
    path: "/organizations",
    body: { name: "  Acme ", slug: " acme " },
    sent: { name: "Acme", slug: "acme" },
    reply: organization,
    status: 201,
    answer: { organization },
  },
  {
    method: "PATCH",
    path: "/organizations/acme",
    body: { name: " New " },
    sent: { name: "New" },
    reply: organization,
    status: 200,
    answer: { organization },
  },
  {
    method: "PATCH",
    path: "/organizations/acme",
    body: { slug: " new " },
    sent: { slug: "new" },
    reply: organization,
    status: 200,
    answer: { organization },
  },
  { method: "DELETE", path: "/organizations/acme", status: 204 },
  {
    method: "GET",
    path: "/organizations/acme/members",
    reply: page([member]),
    status: 200,
    answer: { members: [member] },
  },
  {
    method: "GET",
    path: "/organizations/acme/members?status=pending",
    reply: page([{ ...member, acceptedAt: null }]),
    status: 200,
    answer: { members: [{ ...member, acceptedAt: null }] },
  },
  { method: "DELETE", path: "/organizations/acme/members/someone/member", status: 204 },
  { method: "DELETE", path: "/organizations/acme/offers/someone/member", status: 204 },
  {
    method: "GET",
    path: "/organizations/acme/member-roles",
    reply: [role],
    status: 200,
    answer: { roles: [role] },
  },
  {
    method: "GET",
    path: "/organizations/acme/member-roles?scope=app",
    tenantPath:
      "/organizations/acme/member-roles?permission=projects%3Aread&permission=projects%3Awrite&permission=projects%3Aarchive",
    reply: [role],
    status: 200,
    answer: { roles: [role] },
  },
  {
    method: "GET",
    path: "/organizations/acme/members/someone/roles",
    reply: [heldRole],
    status: 200,
    answer: { roles: [heldRole] },
  },
  {
    method: "POST",
    path: "/organizations/acme/members/someone/roles",
    body: { roleId: " role-1 " },
    sent: { roleId: "role-1" },
    reply: assignment,
    status: 201,
    answer: { assignment },
  },
  { method: "DELETE", path: "/organizations/acme/members/someone/roles/role-1", status: 204 },
  {
    method: "GET",
    path: "/organizations/acme/invitations",
    tenantPath: "/organizations/acme/invitations?status=unaccepted",
    reply: page([invitation]),
    status: 200,
    answer: { invitations: [invitation] },
  },
  {
    method: "POST",
    path: "/organizations/acme/invitations",
    body: { email: " a@example.com ", role: " owner " },
    sent: { email: "a@example.com", role: "owner", return_to: APP_ORIGIN + "/app" },
    reply: membershipOffered,
    status: 201,
    answer: { outcome: membershipOffered },
  },
  {
    method: "POST",
    path: "/organizations/acme/invitations",
    body: { email: "a@example.com" },
    sent: { email: "a@example.com", role: "member", return_to: APP_ORIGIN + "/app" },
    reply: invited,
    status: 201,
    answer: { outcome: invited },
  },
  { method: "DELETE", path: "/organizations/acme/invitations/invite-1", status: 204 },
  {
    method: "GET",
    path: "/offers",
    tenantPath: "/organizations/offers",
    reply: { offers: [], unverifiedEmail: null },
    status: 200,
    answer: { offers: [], unverifiedEmail: null },
  },
  {
    method: "POST",
    path: "/offers/offer-1/accept",
    tenantPath: "/organizations/offers/offer-1/accept",
    reply: acceptedOffer,
    status: 200,
    answer: acceptedOffer,
  },
];

describe("the workspace organization API", () => {
  it("forwards the authenticated form token when accepting an offer or asking to archive a project", async () => {
    const org = randomUUID();
    const project = await projects.create(org, "Archive me");
    replies.push(
      Response.json(acceptedOffer),
      Response.json({
        memberships: [
          { org_id: org, roles: ["member"] },
          { org_id: "another-workspace", roles: ["member"] },
        ],
        cursor: null,
      }),
      Response.json({ results: { "projects:archive": true } }),
    );
    for (const path of ["/offers/offer-1/accept", "/projects/" + project.id + "/archive"]) {
      const response = await app.request(APP_ORIGIN + "/api" + path, {
        method: "POST",
        body: new URLSearchParams({ access_token: "workspace-token" }),
      });
      expect(response.status).toBe(200);
    }
    expect(tenantRequests.map(({ target, authorization }) => [target, authorization])).toEqual([
      ["/api/organizations/offers/offer-1/accept", AUTHORIZATION],
      ["/api/memberships", AUTHORIZATION],
      ["/api/check", AUTHORIZATION],
    ]);
  });

  it.each(relays)(
    "$method $path relays the person's token, maps success, and preserves the tenant's refusal",
    async (route) => {
      replies.push(
        route.reply === undefined
          ? new Response(null, { status: 204 })
          : Response.json(route.reply),
      );
      const result = await request(route.method, route.path, route.body);
      expect(result.status).toBe(route.status);
      const answer = route.answer === undefined ? await result.text() : await result.json();
      expect(answer).toEqual(route.answer ?? "");
      expect(tenantRequests).toEqual([
        {
          method: route.method,
          target: "/api" + (route.tenantPath ?? route.path),
          authorization: AUTHORIZATION,
          body: route.sent ?? null,
        },
      ]);

      replies.push(Response.json({ detail: "membership changed" }, { status: 409 }));
      const refused = await request(route.method, route.path, route.body);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual({
        error: "refused_by_tenant",
        detail: "membership changed",
      });
    },
  );

  it("lists memberships across cursor pages and names the current organization", async () => {
    const membership = { org_id: "acme", org_slug: "acme-co", name: "Acme", roles: ["owner"] };
    replies.push(
      Response.json({ memberships: [{ ...membership, org_id: "other" }], cursor: "page two" }),
      Response.json({ memberships: [membership], cursor: null }),
    );
    const result = await request("GET", "/organizations");
    expect(await result.json()).toEqual({
      activeOrganizationId: "acme",
      organizations: [
        { id: "other", slug: "acme-co", name: "Acme", roles: ["owner"] },
        { id: "acme", slug: "acme-co", name: "Acme", roles: ["owner"] },
      ],
    });
    expect(tenantRequests.map((r) => r.target)).toEqual([
      "/api/memberships",
      "/api/memberships?cursor=page+two",
    ]);
  });

  it("keeps the active organization empty when introspection has no subject", async () => {
    delete claims.sub;
    replies.push(
      Response.json({
        memberships: [{ org_id: "acme", org_slug: "acme", name: "Acme", roles: ["member"] }],
        cursor: null,
      }),
    );
    const result = await request("GET", "/organizations");
    expect(result.status).toBe(200);
    expect((await result.json()).activeOrganizationId).toBeNull();
  });

  it("removes only the named member's grants, strongest first, and stops on refusal", async () => {
    const roster = [
      { ...member, role: "observer" },
      { ...member, role: "member" },
      member,
      { ...member, userId: "other", role: "admin" },
      { ...member, role: "admin" },
    ];
    replies.push(
      Response.json(page(roster)),
      ...roster.slice(0, 4).map(() => new Response(null, { status: 204 })),
    );
    expect((await request("DELETE", "/organizations/acme/members/someone")).status).toBe(204);
    expect(tenantRequests.map((r) => r.target)).toEqual([
      "/api/organizations/acme/members",
      ...["owner", "admin", "member", "observer"].map(
        (r) => "/api/organizations/acme/members/someone/" + r,
      ),
    ]);
    replies.push(
      Response.json(page(roster)),
      Response.json({ detail: "lost permission" }, { status: 403 }),
    );
    const refused = await request("DELETE", "/organizations/acme/members/someone");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "refused_by_tenant", detail: "lost permission" });
    expect(tenantRequests).toHaveLength(7);
  });

  it("returns the roster error, distinguishes an absent member and refuses self-removal before lookup", async () => {
    const self = await request("DELETE", "/organizations/acme/members/person");
    expect([self.status, await self.json()]).toEqual([
      400,
      {
        error: "invalid_request",
        code: "self_removal",
        detail:
          "Removing yourself would revoke the role you manage with part-way through; ask another owner or administrator.",
      },
    ]);
    expect(tenantRequests).toHaveLength(0);
    replies.push(Response.json({ detail: "busy" }, { status: 429 }), Response.json(page([member])));
    const refused = await request("DELETE", "/organizations/acme/members/absent");
    expect([refused.status, await refused.json()]).toEqual([
      429,
      { error: "refused_by_tenant", detail: "busy" },
    ]);
    const missing = await request("DELETE", "/organizations/acme/members/absent");
    expect([missing.status, await missing.json()]).toEqual([
      404,
      { error: "not_found", detail: "No such member." },
    ]);
  });
});

describe("the workspace API's validation", () => {
  it.each([
    [
      "POST",
      "/organizations",
      { slug: "acme" },
      "An organization needs a name and a slug: lowercase letters, numbers and single hyphens.",
    ],
    [
      "POST",
      "/organizations",
      { name: "Acme" },
      "An organization needs a name and a slug: lowercase letters, numbers and single hyphens.",
    ],
    ["PATCH", "/organizations/acme", null, "Give the organization a new name, slug, or both."],
    [
      "POST",
      "/organizations/acme/members/user/roles",
      { roleId: 42 },
      "Name the role to grant by its id.",
    ],
    [
      "POST",
      "/organizations/acme/invitations",
      "empty",
      "An invitation needs the email address to invite.",
    ],
  ] as const)(
    "rejects invalid input on %s %s before a tenant call",
    async (method, path, body, detail) => {
      const response = await request(method, path, body);
      expect([response.status, await response.json()]).toEqual([
        400,
        { error: "invalid_request", detail },
      ]);
      expect(tenantRequests).toEqual([]);
    },
  );

  it.each([
    [
      "A\nB",
      "hidden_characters",
      "The name contains a line break or a control, formatting or bidirectional character.",
    ],
    ["x".repeat(101), "too_long", "The name is longer than 100 UTF-16 code units."],
  ])(
    "reports %s as %s on both organization writes and project creation",
    async (name, reason, detail) => {
      claims.permissions = ["projects:write"];
      for (const [method, path, code] of [
        ["POST", "/organizations", "invalid_organization_name"],
        ["PATCH", "/organizations/acme", "invalid_organization_name"],
        ["POST", "/projects", "invalid_project_name"],
      ] as const) {
        const response = await request(method, path, { name, slug: "acme" });
        expect([response.status, await response.json()]).toEqual([
          400,
          { error: "invalid_request", code, reason, detail },
        ]);
      }
      expect(tenantRequests).toEqual([]);
    },
  );

  it("handles an authenticated client credential with no person or active workspace", async () => {
    claims = {};
    for (const [method, path, status, code] of [
      ["GET", "/projects", 403, "project_read_forbidden"],
      ["GET", "/projects/example", 403, "project_read_forbidden"],
      ["POST", "/projects", 400, "organization_required"],
    ] as const) {
      const result = await request(method, path);
      expect(result.status).toBe(status);
      expect(await result.json()).toMatchObject({ code });
    }
    expect(tenantRequests).toEqual([]);
    replies.push(Response.json({ memberships: [], cursor: null }), Response.json(page([])));
    const list = await request("GET", "/organizations");
    expect([list.status, await list.json()]).toEqual([
      200,
      { organizations: [], activeOrganizationId: null },
    ]);
    const absent = await request("DELETE", "/organizations/acme/members/nobody");
    expect([absent.status, await absent.json()]).toEqual([
      404,
      { error: "not_found", detail: "No such member." },
    ]);
    expect(tenantRequests.map(({ method, target }) => [method, target])).toEqual([
      ["GET", "/api/memberships"],
      ["GET", "/api/organizations/acme/members"],
    ]);
  });

  it("reports missing names and explicit permission errors without touching a project", async () => {
    const list = await request("GET", "/projects");
    expect([list.status, await list.json()]).toEqual([
      403,
      {
        error: "forbidden",
        code: "project_read_forbidden",
        detail: "The permissions claim does not include projects:read.",
      },
    ]);
    const one = await request("GET", "/projects/" + randomUUID());
    expect([one.status, await one.json()]).toEqual([
      403,
      { error: "forbidden", code: "project_read_forbidden", detail: "Cannot read projects." },
    ]);
    const denied = await request("POST", "/projects", { name: "example" });
    expect([denied.status, await denied.json()]).toEqual([
      403,
      {
        error: "forbidden",
        code: "project_create_forbidden",
        detail:
          "The permissions claim does not include projects:write in the organization the credential acts in.",
      },
    ]);
    claims.permissions = ["projects:write"];
    const missing = await request("POST", "/projects", null);
    expect([missing.status, await missing.json()]).toEqual([
      400,
      {
        error: "invalid_request",
        code: "invalid_project_name",
        reason: "missing",
        detail: "The name has no visible characters.",
      },
    ]);
    delete claims.org_id;
    const noOrg = await request("POST", "/projects", { name: "example" });
    expect([noOrg.status, await noOrg.json()]).toEqual([
      400,
      {
        error: "invalid_request",
        code: "organization_required",
        detail:
          "A project is created in the organization the credential acts in, and this one acts in none.",
      },
    ]);
    expect(tenantRequests).toEqual([]);
  });
});

describe("the workspace's projects", () => {
  function membership(id: string) {
    return { org_id: id, org_slug: "slug", name: "Name", roles: ["member"] };
  }

  it("offers sign-in for a withheld membership and excludes its projects and activity", async () => {
    const id = randomUUID();
    claims.org_id = id;
    const project = await projects.create(id, "Requires MFA");
    claims.permissions = ["projects:read", "projects:write", "projects:archive"];
    const memberships = {
      memberships: [
        { org_id: id, org_slug: "restricted", name: "Restricted", step_up_required: true },
      ],
      cursor: null,
    };
    const get = async (path: string) => {
      replies.push(Response.json(memberships));
      return await request("GET", path);
    };
    expect(await (await get("/organizations")).json()).toEqual({
      activeOrganizationId: null,
      organizations: [
        { id, slug: "restricted", name: "Restricted", roles: [], stepUpRequired: true },
      ],
    });
    expect(await (await get("/projects")).json()).toEqual({
      projects: [],
      organizationId: null,
      canCreate: false,
    });
    expect((await get(`/projects/${project.id}`)).status).toBe(404);
  });

  it("requires usable membership roles before exposing a project", async () => {
    const id = randomUUID();
    const project = await projects.create(id, "Member project");
    claims.org_id = id;
    claims.permissions = ["projects:read"];
    for (const standing of [{}, { step_up_required: true, roles: ["owner"] }]) {
      replies.push(
        Response.json({
          memberships: [{ org_id: id, org_slug: "acme", name: "Acme", ...standing }],
          cursor: null,
        }),
      );
      expect((await request("GET", "/projects/" + project.id)).status).toBe(404);
    }
  });

  it("creates under the credential’s organization, filters lists by it and lists all memberships without an active organization", async () => {
    const active = randomUUID();
    const other = randomUUID();
    claims.org_id = active;
    claims.permissions = ["projects:read", "projects:write"];
    const created = await request("POST", "/projects", { name: " Launch ", organizationId: other });
    const project = (await created.json()).project;
    expect([created.status, project]).toEqual([
      201,
      { id: expect.any(String), name: "Launch", organizationId: active, archived: false },
    ]);
    const elsewhere = await projects.create(other, "Elsewhere");
    const memberships = { memberships: [membership(active), membership(other)], cursor: null };
    replies.push(Response.json(memberships), Response.json(memberships));
    expect(await (await request("GET", "/projects")).json()).toEqual({
      projects: [project],
      organizationId: active,
      canCreate: true,
    });
    delete claims.org_id;
    expect(await (await request("GET", "/projects")).json()).toEqual({
      projects: [project, elsewhere],
      organizationId: null,
      canCreate: false,
    });
  });

  it("consults only the project's organization for read and archive and acts on the current decision", async () => {
    claims.permissions = ["projects:read"];
    const org = randomUUID();
    const project = await projects.create(org, "Roadmap");
    const memberships = { memberships: [membership(org)], cursor: null };
    for (const [path, method, perms, decision, status, answer] of [
      [
        "",
        "GET",
        ["projects:read", "projects:archive"],
        { "projects:read": false },
        403,
        { error: "forbidden", code: "project_read_forbidden", detail: "Cannot read this project." },
      ],
      [
        "",
        "GET",
        ["projects:read", "projects:archive"],
        { "projects:read": true },
        200,
        { project, canArchive: false },
      ],
      [
        "",
        "GET",
        ["projects:read", "projects:archive"],
        { "projects:read": true, "projects:archive": true },
        200,
        { project, canArchive: true },
      ],
      [
        "/archive",
        "POST",
        ["projects:archive"],
        { "projects:archive": false },
        403,
        {
          error: "forbidden",
          code: "archive_forbidden",
          detail: "The tenant answered live that the caller lacks projects:archive there.",
        },
      ],
      [
        "/archive",
        "POST",
        ["projects:archive"],
        { "projects:archive": true },
        200,
        { project: { ...project, archived: true } },
      ],
    ] as const) {
      replies.push(Response.json(memberships), Response.json({ results: decision }));
      const result = await request(method, "/projects/" + project.id + path);
      expect([result.status, await result.json()]).toEqual([status, answer]);
      expect(tenantRequests.at(-1)).toEqual({
        method: "POST",
        target: "/api/check",
        authorization: AUTHORIZATION,
        body: { permissions: perms, resource: { type: "organization", id: org } },
      });
    }
    expect(await projects.find(project.id)).toEqual({ ...project, archived: true });
  });

  it("gives the same absent-project response for unknown ids and absent membership", async () => {
    claims.permissions = ["projects:read"];
    const project = await projects.create(randomUUID(), "Private");
    for (const [suffix, method] of [
      ["", "GET"],
      ["/archive", "POST"],
    ] as const) {
      for (const id of [randomUUID(), project.id]) {
        if (id === project.id)
          replies.push(Response.json({ memberships: [membership(randomUUID())], cursor: null }));
        const result = await request(method, "/projects/" + id + suffix);
        expect([result.status, await result.json()]).toEqual([
          404,
          { error: "not_found", detail: "No such project." },
        ]);
      }
    }
    expect(tenantRequests.map((r) => r.target)).toEqual(["/api/memberships", "/api/memberships"]);
  });
});

describe("the workspace API’s tenant errors and paging", () => {
  it("keeps the unaccepted-invitation query on subsequent pages and discards partial listings on refusal", async () => {
    const next = { ...invitation, id: "invitation-2" };
    replies.push(Response.json(page([invitation], "page two")), Response.json(page([next])));
    const path = "/organizations/acme/invitations";
    const complete = await request("GET", path);
    expect([complete.status, await complete.json()]).toEqual([
      200,
      { invitations: [invitation, next] },
    ]);
    expect(tenantRequests.map((r) => r.target)).toEqual([
      "/api" + path + "?status=unaccepted",
      "/api" + path + "?status=unaccepted&cursor=page+two",
    ]);
    replies.push(Response.json(page([invitation], "again")), new Response("busy", { status: 429 }));
    const refused = await request("GET", path);
    expect([refused.status, await refused.json()]).toEqual([
      429,
      {
        error: "refused_by_tenant",
        detail:
          "GET /api/organizations/acme/invitations?status=unaccepted&cursor=again answered 429",
      },
    ]);
  });

  it.each([400, 403, 404, 409, 429])(
    "relays a documented %i with a fallback when detail is absent",
    async (status) => {
      for (const body of ["not JSON", "null", "true", '{"detail":7}']) {
        replies.push(new Response(body, { status }));
        const result = await request("GET", "/offers");
        expect([result.status, await result.json()]).toEqual([
          status,
          {
            error: "refused_by_tenant",
            detail: "GET /api/organizations/offers answered " + status,
          },
        ]);
      }
    },
  );

  it("distinguishes unexpected gateway errors, including a membership failure", async () => {
    for (const [path, target] of [
      ["/offers", "/api/organizations/offers"],
      ["/organizations", "/api/memberships"],
    ] as const) {
      replies.push(new Response(null, { status: 503 }));
      const result = await request("GET", path);
      expect([result.status, await result.json()]).toEqual([
        502,
        { error: "bad_gateway", detail: "GET " + target + " answered 503" },
      ]);
    }
  });

  it("relays the permission-check limit and only a numeric Retry-After, and handles a failed check as a gateway failure", async () => {
    const org = randomUUID();
    const project = await projects.create(org, "Roadmap");
    for (const seconds of ["1", "123456789", "1234567890", null]) {
      replies.push(
        Response.json({ memberships: [{ org_id: org, roles: ["member"] }], cursor: null }),
        new Response(null, {
          status: 429,
          headers: seconds ? { "retry-after": seconds } : undefined,
        }),
      );
      const result = await request("POST", "/projects/" + project.id + "/archive");
      expect([result.status, result.headers.get("retry-after"), await result.json()]).toEqual([
        429,
        seconds && seconds.length <= 9 ? seconds : null,
        {
          error: "permission_check_refused",
          detail: "The permission check is temporarily refused; try again after Retry-After.",
        },
      ]);
    }
    replies.push(
      Response.json({ memberships: [{ org_id: org, roles: ["member"] }], cursor: null }),
      new Response(null, { status: 500 }),
    );
    const failed = await request("POST", "/projects/" + project.id + "/archive");
    expect([failed.status, await failed.json()]).toEqual([
      502,
      { error: "bad_gateway", detail: "POST /api/check answered 500" },
    ]);
  });

  it("shows a delivered organization event to its members and reports whether deliveries are configured", async () => {
    const organizationId = randomUUID();
    const occurredAt = new Date().toISOString();
    const deliveryId = randomUUID();
    const event = {
      id: randomUUID(),
      type: "admin.organization.update",
      occurredAt,
      tenantId: "tenant",
      data: {
        actor: { type: "user", id: "person" },
        target: { type: "organization", id: organizationId },
      },
    };
    const body = JSON.stringify(event);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", WEBHOOK_KEY)
      .update(`${deliveryId}.${timestamp}.${body}`)
      .digest("base64url");
    const delivered = await app.request(APP_ORIGIN + "/webhooks/udibo", {
      method: "POST",
      headers: {
        "udibo-webhook-id": deliveryId,
        "udibo-webhook-timestamp": String(timestamp),
        "udibo-webhook-signature": "v1," + signature,
      },
      body,
    });
    expect(delivered.status).toBe(204);
    const noWebhook = createServerApp({ ...config, webhookSecret: undefined }, db, log);
    const memberships = [
      { org_id: organizationId, org_slug: "workspace", name: "Workspace", roles: ["member"] },
    ];
    for (const [serverApp, connected] of [
      [app, true],
      [noWebhook.app, false],
    ] as const) {
      replies.push(Response.json({ memberships, cursor: null }));
      const feed = await serverApp.request(APP_ORIGIN + "/api/activity", {
        headers: { authorization: AUTHORIZATION },
      });
      expect([feed.status, await feed.json()]).toEqual([
        200,
        {
          webhooksConnected: connected,
          activity: [
            {
              deliveryId,
              eventId: event.id,
              type: event.type,
              occurredAt,
              organizationId,
              actorId: "person",
            },
          ],
        },
      ]);
    }
    replies.push(
      Response.json({
        memberships: [
          {
            org_id: organizationId,
            name: "Workspace",
            org_slug: "workspace",
            step_up_required: true,
          },
        ],
        cursor: null,
      }),
    );
    const withheld = await request("GET", "/activity");
    expect((await withheld.json()).activity).toEqual([]);
  });

  it("reports an empty activity feed when the caller has no memberships", async () => {
    replies.push(Response.json({ memberships: [], cursor: null }));
    const result = await request("GET", "/activity");
    expect([result.status, await result.json()]).toEqual([
      200,
      { webhooksConnected: true, activity: [] },
    ]);
    expect(tenantRequests).toEqual([
      { method: "GET", authorization: AUTHORIZATION, body: null, target: "/api/memberships" },
    ]);
  });
});
