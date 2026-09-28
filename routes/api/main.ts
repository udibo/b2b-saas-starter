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
 * - `POST /api/projects/:projectId/archive` names an **organization**, which
 *   the token may not be carrying, so it asks the tenant's `POST /api/check`.
 *   A project in an organization the caller does not belong to answers `404`
 *   exactly as an unknown id does, so the pair cannot be used to learn which
 *   ids exist.
 *
 * The **organization** routes are a relay: each forwards the caller's own token
 * to the matching endpoint on the tenant's host and hands back what it
 * answered, so this app's own screens create organizations, invite teammates
 * and show a roster instead of sending people to a hosted page for them. They
 * carry no authorization logic of their own and must not grow any — the tenant
 * decides from the caller's accepted membership, which is why none of them
 * takes a user id or a tenant.
 *
 * `/offers` and `/offers/:offerId/accept` are the invitee's half of that, and
 * what `routes/invitation.tsx` is built on. Accepting answers a `200` whose
 * `status` word says what happened — `accepted`, `invalid`, `expired` or
 * `wrong-account` — and this relay hands that word back untouched: they are
 * outcomes for the landing to render, not errors, and turning one into a
 * refusal of this app's own invention would tell the person something the
 * tenant did not say.
 *
 * A refusal the caller can cause comes back with the tenant's own status and
 * `detail` for the UI to render. Anything else raises
 * {@linkcode TenantApiError} and this app answers `502`: the person cannot fix
 * it and must not be told they can.
 *
 * @module
 */

import { type Context, Hono } from "hono";

import type { HonoResourceServerVariables } from "@udibo/oauth2/hono/resource-server";

import { APP_ORIGIN, UDIBO_WEBHOOK_SECRET } from "@/config.ts";
import { activityFor } from "@/data/activity.ts";
import { archiveProject, findProject, projectsFor } from "@/data/projects.ts";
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
  inviteToOrganization,
  listMemberships,
  listOffers,
  listOrganizationMembers,
  type Membership,
  TenantApiError,
  type TenantRefusal,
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
    decidedBy: "permissions claim",
    permissions: user.permissions,
  });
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
