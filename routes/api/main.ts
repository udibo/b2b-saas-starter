/**
 * This app's own API, mounted at `/api/*`. Every route sits behind
 * `bff.attachToken()` (session cookie → `Authorization` header) +
 * `resourceServer.protect()` (introspect that token against the tenant), so a
 * handler can both read the introspected claims and forward the same token to
 * the tenant's own APIs.
 *
 * Two families live here. The **projects** routes are this app's own domain,
 * and they carry the one design decision the starter is built around — the two
 * authorization styles, which the README walks through:
 *
 * - `GET /api/projects` decides from the **`permissions` claim** — one field
 *   already on the request, no extra call. The claim is scoped: when the
 *   credential carries `org_id`, the set was resolved for **that** organization
 *   plus tenant-wide roles, so the listing narrows to it. Without `org_id` the
 *   set is tenant-wide only, which does hold everywhere, so the listing spans
 *   every membership.
 * - `POST /api/projects` decides from the claim too, because the organization
 *   it creates in is the one the credential names (`org_id`) — never one the
 *   body names. Without `org_id` there is no organization to create in.
 * - `POST /api/projects/:projectId/archive` names an **organization**, which
 *   the token may not be carrying, so it asks the tenant's `POST /api/check`.
 *   A project in an organization the caller does not belong to answers `404`
 *   exactly as an unknown id does, so the pair cannot be used to learn which
 *   ids exist.
 *
 * The **organization** routes are a relay: each forwards the caller's own token
 * to the matching endpoint on the tenant's host and hands back what it
 * answered, so this app's own screens create, rename and delete organizations,
 * invite teammates and withdraw invitations, show a roster and remove people
 * from it, and list, grant or revoke the application roles a member holds in
 * one, instead of sending people to a hosted page for any of it. They carry no
 * authorization logic of their own and must not grow any — the tenant decides
 * from the caller's accepted membership, which is why none of them takes a
 * tenant, and the ids they do take (a member, an invitation, a role) name what
 * the caller is acting **on**, never who is acting.
 *
 * One of them composes several tenant calls: `DELETE
 * /organizations/:organizationId/members/:userId` removes a **person**. A
 * person holds one membership row per role, and the roster lists their
 * accepted rows, so it revokes each of those, owner rows first — a row the
 * tenant refuses stops it there with that refusal, so an admin reaching for an
 * owner removes nothing. Revoking the last of those rows is what removes them,
 * and the tenant withdraws every offer still open to them in the organization
 * in the same step, so nothing is left for them to accept their way back in
 * with — an owner offer an admin could not have touched included. It refuses
 * the caller's own id with `400` and
 * `code: "self_removal"` before touching anything, since revoking the row they
 * manage with would strand the rest. The per-role
 * `DELETE …/members/:userId/:role` underneath it is the tenant's own verb,
 * relayed as it is.
 *
 * `/offers` and `/offers/:offerId/accept` are the invitee's half of that, and
 * what `routes/invitation.tsx` is built on. Accepting answers a `200` whose
 * `status` word says what happened — `accepted`, `invalid`, `expired` or
 * `wrong-account` — and this relay hands that word back untouched: they are
 * outcomes for the landing to render, not errors, and turning one into a
 * refusal of this app's own invention would tell the person something the
 * tenant did not say.
 *
 * A refusal the caller can cause comes back with the tenant's own status, and
 * its `detail` for a developer reading the response — the screens word every
 * refusal themselves from the status, because the tenant's sentence names ids,
 * tenants and grants that belong nowhere near an end user. Anything else
 * raises {@linkcode TenantApiError} and this app answers `502`, whose `detail`
 * names the endpoint that failed for the same reader: the person cannot fix
 * it and must not be told they can.
 *
 * @module
 */

import { type Context, Hono } from "hono";

import type { HonoResourceServerVariables } from "@udibo/oauth2/hono/resource-server";

import { APP_ORIGIN, UDIBO_WEBHOOK_SECRET } from "@/config.ts";
import { NAME_LIMIT, type NameProblem, nameProblem } from "@/names.ts";
import { activityFor } from "@/data/activity.ts";
import {
  archiveProject,
  createProject,
  findProject,
  projectsFor,
} from "@/data/projects.ts";
import {
  bff,
  resourceServer,
  type TenantClient,
  type TenantUser,
} from "@/oauth2/server.ts";
import {
  acceptOffer,
  checkPermissions,
  createOrganization,
  deleteOrganization,
  grantMemberRole,
  inviteToOrganization,
  listMemberAppRoles,
  listMemberRoles,
  listMemberships,
  listOffers,
  listOrganizationInvitations,
  listOrganizationMembers,
  type Membership,
  revokeMemberRole,
  revokeMembership,
  TenantApiError,
  type TenantRefusal,
  updateOrganization,
  withdrawInvitation,
} from "@/udibo/tenant-api.ts";

type ApiEnv = {
  Variables: HonoResourceServerVariables<TenantClient, TenantUser>;
};

const app = new Hono<ApiEnv>();

app.use(bff.attachToken(), resourceServer.protect());

app.onError((error, c) => {
  if (error instanceof TenantApiError) {
    return c.json({ error: "bad_gateway", detail: error.message }, 502);
  }
  throw error;
});

function authorization(c: Context<ApiEnv>): string {
  return c.req.header("authorization") ?? "";
}

function refused(c: Context<ApiEnv>, refusal: TenantRefusal): Response {
  return c.json({
    error: "refused_by_tenant",
    detail: refusal.detail,
  }, refusal.status as 400 | 403 | 404 | 409 | 429);
}

const NAME_DETAIL: Record<NameProblem, string> = {
  missing: "The name has no visible characters.",
  hidden_characters:
    "The name contains a line break or a control, formatting or bidirectional character.",
  too_long:
    `The name is longer than ${NAME_LIMIT} UTF-16 code units, the unit a text input's maxLength counts.`,
};

function refusedName(
  c: Context<ApiEnv>,
  code: "invalid_project_name" | "invalid_organization_name",
  problem: NameProblem,
): Response {
  return c.json({
    error: "invalid_request",
    code,
    reason: problem,
    detail: NAME_DETAIL[problem],
  }, 400);
}

function textField(body: unknown, field: string): string {
  const value = (body as Record<string, unknown> | null)?.[field];
  return typeof value === "string" ? value.trim() : "";
}

app.get("/organizations", async (c) => {
  const memberships = await listMemberships(authorization(c));
  return c.json({
    organizations: memberships.map((membership: Membership) => ({
      id: membership.org_id,
      slug: membership.org_slug,
      name: membership.name,
      roles: membership.roles,
    })),
  });
});

app.post("/organizations", async (c) => {
  const body = await c.req.json().catch(() => null);
  const input = {
    name: textField(body, "name"),
    slug: textField(body, "slug"),
  };
  if (!input.name || !input.slug) {
    return c.json({
      error: "invalid_request",
      detail:
        "An organization needs a name and a slug. The slug is its stable handle: lowercase letters, numbers and single hyphens.",
    }, 400);
  }
  const problem = nameProblem(input.name);
  if (problem) return refusedName(c, "invalid_organization_name", problem);
  const result = await createOrganization(authorization(c), input);
  return result.ok
    ? c.json({ organization: result.value }, 201)
    : refused(c, result.refusal);
});

app.post("/organizations/:organizationId/invitations", async (c) => {
  const body = await c.req.json().catch(() => null);
  const input = {
    email: textField(body, "email"),
    role: textField(body, "role") || "member",
  };
  if (!input.email) {
    return c.json({
      error: "invalid_request",
      detail: "An invitation needs the email address to offer the role to.",
    }, 400);
  }
  const result = await inviteToOrganization(
    authorization(c),
    c.req.param("organizationId"),
    { ...input, return_to: `${APP_ORIGIN}/` },
  );
  return result.ok
    ? c.json({ outcome: result.value }, 201)
    : refused(c, result.refusal);
});

app.get("/offers", async (c) => {
  const result = await listOffers(authorization(c));
  return result.ok ? c.json(result.value) : refused(c, result.refusal);
});

app.post("/offers/:offerId/accept", async (c) => {
  const result = await acceptOffer(authorization(c), c.req.param("offerId"));
  return result.ok ? c.json(result.value) : refused(c, result.refusal);
});

app.get("/organizations/:organizationId/members", async (c) => {
  const result = await listOrganizationMembers(
    authorization(c),
    c.req.param("organizationId"),
  );
  return result.ok
    ? c.json({ members: result.value })
    : refused(c, result.refusal);
});

app.patch("/organizations/:organizationId", async (c) => {
  const body = await c.req.json().catch(() => null);
  const input = {
    ...(textField(body, "name") ? { name: textField(body, "name") } : {}),
    ...(textField(body, "slug") ? { slug: textField(body, "slug") } : {}),
  };
  if (!input.name && !input.slug) {
    return c.json({
      error: "invalid_request",
      detail: "Give the organization a new name, a new handle, or both.",
    }, 400);
  }
  const problem = input.name === undefined ? null : nameProblem(input.name);
  if (problem) return refusedName(c, "invalid_organization_name", problem);
  const result = await updateOrganization(
    authorization(c),
    c.req.param("organizationId"),
    input,
  );
  return result.ok
    ? c.json({ organization: result.value })
    : refused(c, result.refusal);
});

app.delete("/organizations/:organizationId", async (c) => {
  const result = await deleteOrganization(
    authorization(c),
    c.req.param("organizationId"),
  );
  return result.ok ? c.body(null, 204) : refused(c, result.refusal);
});

app.get("/organizations/:organizationId/member-roles", async (c) => {
  const result = await listMemberRoles(
    authorization(c),
    c.req.param("organizationId"),
  );
  return result.ok
    ? c.json({ roles: result.value })
    : refused(c, result.refusal);
});

app.get("/organizations/:organizationId/invitations", async (c) => {
  const result = await listOrganizationInvitations(
    authorization(c),
    c.req.param("organizationId"),
  );
  return result.ok
    ? c.json({ invitations: result.value })
    : refused(c, result.refusal);
});

app.delete(
  "/organizations/:organizationId/invitations/:invitationId",
  async (c) => {
    const result = await withdrawInvitation(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("invitationId"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  },
);

app.get("/organizations/:organizationId/members/:userId/roles", async (c) => {
  const result = await listMemberAppRoles(
    authorization(c),
    c.req.param("organizationId"),
    c.req.param("userId"),
  );
  return result.ok
    ? c.json({ roles: result.value })
    : refused(c, result.refusal);
});

app.post("/organizations/:organizationId/members/:userId/roles", async (c) => {
  const body = await c.req.json().catch(() => null);
  const roleId = textField(body, "roleId");
  if (!roleId) {
    return c.json({
      error: "invalid_request",
      detail: "Name the role to grant by its id.",
    }, 400);
  }
  const result = await grantMemberRole(
    authorization(c),
    c.req.param("organizationId"),
    c.req.param("userId"),
    roleId,
  );
  return result.ok
    ? c.json({ assignment: result.value }, 201)
    : refused(c, result.refusal);
});

app.delete(
  "/organizations/:organizationId/members/:userId/roles/:roleId",
  async (c) => {
    const result = await revokeMemberRole(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("userId"),
      c.req.param("roleId"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  },
);

const TIER_ORDER = ["owner", "admin", "member"];

function ownerFirst(a: string, b: string): number {
  const rank = (role: string) => {
    const index = TIER_ORDER.indexOf(role);
    return index === -1 ? TIER_ORDER.length : index;
  };
  return rank(a) - rank(b);
}

app.delete("/organizations/:organizationId/members/:userId", async (c) => {
  const organizationId = c.req.param("organizationId");
  const userId = c.req.param("userId");
  const { user } = resourceServer.getContext(c);
  if (user?.id === userId) {
    return c.json({
      error: "invalid_request",
      code: "self_removal",
      detail:
        "Removing yourself would revoke the role you manage with part-way through; ask another owner or administrator.",
    }, 400);
  }
  const roster = await listOrganizationMembers(
    authorization(c),
    organizationId,
  );
  if (!roster.ok) return refused(c, roster.refusal);
  const held = roster.value
    .filter((member) => member.userId === userId)
    .map((member) => member.role)
    .sort(ownerFirst);
  if (held.length === 0) {
    return c.json({ error: "not_found", detail: "No such member." }, 404);
  }
  for (const role of held) {
    const result = await revokeMembership(
      authorization(c),
      organizationId,
      userId,
      role,
    );
    if (!result.ok) return refused(c, result.refusal);
  }
  return c.body(null, 204);
});

app.delete(
  "/organizations/:organizationId/members/:userId/:role",
  async (c) => {
    const result = await revokeMembership(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("userId"),
      c.req.param("role"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  },
);

app.get("/projects", async (c) => {
  const { user } = resourceServer.getContext(c);
  if (!user?.permissions.includes("projects:read")) {
    return c.json({
      error: "forbidden",
      code: "project_read_forbidden",
      detail:
        "Your permissions claim does not include projects:read. Ask an administrator of your tenant for a role that carries it.",
      permissions: user?.permissions ?? [],
    }, 403);
  }
  const memberships = await listMemberships(authorization(c));
  const answersFor = user.organizationId
    ? memberships.filter((membership: Membership) =>
      membership.org_id === user.organizationId
    )
    : memberships;
  const listed = await Promise.all(
    answersFor.map((membership: Membership) => projectsFor(membership.org_id)),
  );
  return c.json({
    projects: listed.flat(),
    organizationId: user.organizationId ?? null,
    canCreate: createsProjects(user),
    decidedBy: "permissions claim",
    permissions: user.permissions,
  });
});

function createsProjects(user: TenantUser): boolean {
  return user.organizationId !== undefined &&
    user.permissions.includes("projects:write");
}

app.post("/projects", async (c) => {
  const { user } = resourceServer.getContext(c);
  if (!user?.organizationId) {
    return c.json({
      error: "invalid_request",
      code: "organization_required",
      detail:
        "A project is created in the organization the credential acts in, and this one acts in none. Sign in to an organization first.",
    }, 400);
  }
  if (!createsProjects(user)) {
    return c.json({
      error: "forbidden",
      code: "project_create_forbidden",
      detail:
        "Your permissions claim does not include projects:write in the organization you are acting in.",
      decidedBy: "permissions claim",
    }, 403);
  }
  const body = await c.req.json().catch(() => null);
  const name = textField(body, "name");
  const problem = nameProblem(name);
  if (problem) return refusedName(c, "invalid_project_name", problem);
  return c.json({
    project: await createProject(user.organizationId, name),
    decidedBy: "permissions claim",
  }, 201);
});

app.get("/activity", async (c) => {
  const memberships = await listMemberships(authorization(c));
  return c.json({
    webhooksConnected: Boolean(UDIBO_WEBHOOK_SECRET),
    activity: await activityFor(
      memberships.map((membership: Membership) => membership.org_id),
    ),
  });
});

app.get("/projects/:projectId", async (c) => {
  const { user } = resourceServer.getContext(c);
  const mayRead = user?.permissions.includes("projects:read") === true;
  if (!mayRead) {
    return c.json({
      error: "forbidden",
      code: "project_read_forbidden",
      detail: "You cannot read this project.",
    }, 403);
  }
  const selected = await findProject(c.req.param("projectId"));
  const memberships = await listMemberships(authorization(c));
  if (
    !selected ||
    !memberships.some((membership) =>
      membership.org_id === selected.organizationId
    )
  ) {
    return c.json({ error: "not_found", detail: "No such project." }, 404);
  }
  const access = await checkPermissions(
    authorization(c),
    ["projects:read", "projects:archive"],
    { type: "organization", id: selected.organizationId },
  );
  if (!access["projects:read"]) {
    return c.json({
      error: "forbidden",
      code: "project_read_forbidden",
      detail: "You cannot read this project.",
    }, 403);
  }
  return c.json({
    project: selected,
    canArchive: Boolean(access["projects:archive"]),
  });
});

app.post("/projects/:projectId/archive", async (c) => {
  const project = await findProject(c.req.param("projectId"));
  const memberships = await listMemberships(authorization(c));
  const visible = project !== undefined &&
    memberships.some((membership: Membership) =>
      membership.org_id === project.organizationId
    );
  if (!project || !visible) {
    return c.json({ error: "not_found", detail: "No such project." }, 404);
  }
  const results = await checkPermissions(
    authorization(c),
    ["projects:archive"],
    { type: "organization", id: project.organizationId },
  );
  if (!results["projects:archive"]) {
    return c.json({
      error: "forbidden",
      code: "archive_forbidden",
      detail:
        "You do not hold projects:archive in that organization. The tenant answered live, so a role granted a moment ago would already count.",
      decidedBy: "POST /api/check",
    }, 403);
  }
  return c.json({
    project: await archiveProject(project),
    decidedBy: "POST /api/check",
  });
});

export default app;
