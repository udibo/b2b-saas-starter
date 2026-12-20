/**
 * This app's own API at `/api/*`. Every route sits behind `bff.attachToken()`
 * (session cookie to `Authorization` header) and `resourceServer.protect()`
 * (introspect that token), so a handler reads the validated claims and can
 * forward the same token to the tenant.
 *
 * The projects routes carry the design this starter is built around, two ways
 * to authorize:
 *
 * - Listing and creating decide from the `permissions` claim, already on the
 *   request. The claim answers for the organization the credential acts in
 *   (`org_id`), so the listing narrows to it, and a project is created there,
 *   never in an organization the body names.
 * - Archiving names a project, whose organization the credential may not act
 *   in, so it asks the tenant live (`POST /api/check`), and a role granted a
 *   moment ago already counts. A project in an organization the caller does
 *   not belong to answers 404, exactly like an unknown id.
 *
 * The organization routes relay the caller's own token to the tenant and hand
 * back what it answered. They hold no authorization logic of their own: the
 * tenant decides from the caller's membership, and the ids they take name what
 * the caller acts on, never who is acting.
 *
 * @module
 */

import { Hono } from "hono";
import type { Context } from "hono";

import { NAME_LIMIT, nameProblem } from "../app/names.ts";
import type { NameProblem } from "../app/names.ts";
import type { ActivityStore } from "./data/activity.ts";
import type { Project, ProjectStore } from "./data/projects.ts";
import type { Auth, ProtectedEnv, TenantUser } from "./oauth2.ts";
import { APP_PERMISSIONS, PROJECTS_ARCHIVE, PROJECTS_READ, PROJECTS_WRITE } from "./permissions.ts";
import { TenantApiError, TenantCheckRefusedError } from "./tenant-api.ts";
import type { Membership, TenantApi, TenantRefusal } from "./tenant-api.ts";

/** What {@linkcode createApi} needs. */
export interface ApiDependencies {
  auth: Auth;
  tenant: TenantApi;
  projects: ProjectStore;
  activity: ActivityStore;
  /** Where an emailed invitation brings the invitee back to. */
  appOrigin: string;
  /** Whether a webhook signing secret is configured, so Activity can say why it is empty. */
  webhooksConnected: boolean;
}

const NAME_DETAIL: Record<NameProblem, string> = {
  missing: "The name has no visible characters.",
  hidden_characters:
    "The name contains a line break or a control, formatting or bidirectional character.",
  too_long: `The name is longer than ${NAME_LIMIT} UTF-16 code units.`,
};

const TIER_ORDER = ["owner", "admin", "member"];

function tierRank(role: string): number {
  const index = TIER_ORDER.indexOf(role);
  return index === -1 ? TIER_ORDER.length : index;
}

function textField(body: unknown, field: string): string {
  if (typeof body !== "object" || body === null) return "";
  const value: unknown = Reflect.get(body, field);
  return typeof value === "string" ? value.trim() : "";
}

function createsProjects(user: TenantUser | undefined): user is TenantUser & {
  organizationId: string;
} {
  return user?.organizationId !== undefined && user.permissions.includes(PROJECTS_WRITE);
}

/** The `/api` routes; mount them at `/api`. */
export function createApi(deps: ApiDependencies): Hono<ProtectedEnv> {
  const { auth, tenant, projects, activity } = deps;
  const app = new Hono<ProtectedEnv>();

  app.use(auth.bff.attachToken(), auth.resourceServer.protect());

  app.onError((error, c) => {
    if (error instanceof TenantCheckRefusedError) {
      if (error.retryAfter !== undefined) c.header("Retry-After", error.retryAfter);
      return c.json(
        {
          error: "permission_check_refused",
          detail: "The permission check is temporarily refused; try again after Retry-After.",
        },
        429,
      );
    }
    if (error instanceof TenantApiError) {
      return c.json({ error: "bad_gateway", detail: error.message }, 502);
    }
    throw error;
  });

  const authorization = (c: Context<ProtectedEnv>): string =>
    `Bearer ${auth.resourceServer.getContext(c).token.accessToken.expose()}`;
  const caller = (c: Context<ProtectedEnv>): TenantUser | undefined =>
    auth.resourceServer.getContext(c).user;

  const refused = (c: Context<ProtectedEnv>, refusal: TenantRefusal): Response =>
    c.json({ error: "refused_by_tenant", detail: refusal.detail }, refusal.status);

  const refusedName = (
    c: Context<ProtectedEnv>,
    code: "invalid_project_name" | "invalid_organization_name",
    problem: NameProblem,
  ): Response =>
    c.json({ error: "invalid_request", code, reason: problem, detail: NAME_DETAIL[problem] }, 400);

  const notFound = (c: Context<ProtectedEnv>, detail: string): Response =>
    c.json({ error: "not_found", detail }, 404);

  async function actingMemberships(c: Context<ProtectedEnv>): Promise<Membership[]> {
    const memberships = await tenant.memberships(authorization(c));
    return memberships.filter(
      (membership) => !membership.step_up_required && !!membership.roles?.length,
    );
  }

  async function visibleProject(
    c: Context<ProtectedEnv>,
  ): Promise<{ project: Project; memberships: Membership[] } | null> {
    const project = await projects.find(c.req.param("projectId") ?? "");
    if (!project) return null;
    const memberships = await actingMemberships(c);
    return memberships.some((membership) => membership.org_id === project.organizationId)
      ? { project, memberships }
      : null;
  }

  app.get("/organizations", async (c) => {
    const memberships = await tenant.memberships(authorization(c));
    return c.json({
      organizations: memberships.map((membership) => ({
        id: membership.org_id,
        slug: membership.org_slug,
        name: membership.name,
        roles: membership.roles ?? [],
        ...(membership.step_up_required ? { stepUpRequired: true } : {}),
      })),
      activeOrganizationId:
        memberships.find(
          (membership) =>
            membership.org_id === caller(c)?.organizationId && !membership.step_up_required,
        )?.org_id ?? null,
    });
  });

  app.post("/organizations", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const input = { name: textField(body, "name"), slug: textField(body, "slug") };
    if (!input.name || !input.slug) {
      return c.json(
        {
          error: "invalid_request",
          detail:
            "An organization needs a name and a slug: lowercase letters, numbers and single hyphens.",
        },
        400,
      );
    }
    const problem = nameProblem(input.name);
    if (problem) return refusedName(c, "invalid_organization_name", problem);
    const result = await tenant.createOrganization(authorization(c), input);
    return result.ok ? c.json({ organization: result.value }, 201) : refused(c, result.refusal);
  });

  app.patch("/organizations/:organizationId", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const name = textField(body, "name");
    const slug = textField(body, "slug");
    if (!name && !slug) {
      return c.json(
        { error: "invalid_request", detail: "Give the organization a new name, slug, or both." },
        400,
      );
    }
    const problem = name ? nameProblem(name) : null;
    if (problem) return refusedName(c, "invalid_organization_name", problem);
    const result = await tenant.updateOrganization(
      authorization(c),
      c.req.param("organizationId"),
      {
        ...(name ? { name } : {}),
        ...(slug ? { slug } : {}),
      },
    );
    return result.ok ? c.json({ organization: result.value }) : refused(c, result.refusal);
  });

  app.delete("/organizations/:organizationId", async (c) => {
    const result = await tenant.deleteOrganization(authorization(c), c.req.param("organizationId"));
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  });

  app.get("/organizations/:organizationId/members", async (c) => {
    const organizationId = c.req.param("organizationId");
    const result =
      c.req.query("status") === "pending"
        ? await tenant.pendingMembers(authorization(c), organizationId)
        : await tenant.members(authorization(c), organizationId);
    return result.ok ? c.json({ members: result.value }) : refused(c, result.refusal);
  });

  app.delete("/organizations/:organizationId/members/:userId", async (c) => {
    const organizationId = c.req.param("organizationId");
    const userId = c.req.param("userId");
    if (caller(c)?.id === userId) {
      return c.json(
        {
          error: "invalid_request",
          code: "self_removal",
          detail:
            "Removing yourself would revoke the role you manage with part-way through; ask another owner or administrator.",
        },
        400,
      );
    }
    const roster = await tenant.members(authorization(c), organizationId);
    if (!roster.ok) return refused(c, roster.refusal);
    const held = roster.value
      .filter((member) => member.userId === userId)
      .map((member) => member.role)
      .sort((one, other) => tierRank(one) - tierRank(other));
    if (held.length === 0) return notFound(c, "No such member.");
    for (const role of held) {
      const result = await tenant.revokeMembership(authorization(c), organizationId, userId, role);
      if (!result.ok) return refused(c, result.refusal);
    }
    return c.body(null, 204);
  });

  app.delete("/organizations/:organizationId/offers/:userId/:role", async (c) => {
    const result = await tenant.withdrawOffer(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("userId"),
      c.req.param("role"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  });

  app.delete("/organizations/:organizationId/members/:userId/:role", async (c) => {
    const result = await tenant.revokeMembership(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("userId"),
      c.req.param("role"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  });

  // `?scope=app` is the App access picker: only the roles conferring this app's
  // keys. Without it, the whole vocabulary, which Settings needs to name every
  // role a member or an invitation holds, another product's included.
  app.get("/organizations/:organizationId/member-roles", async (c) => {
    const result = await tenant.memberRoleOptions(
      authorization(c),
      c.req.param("organizationId"),
      c.req.query("scope") === "app" ? APP_PERMISSIONS : [],
    );
    return result.ok ? c.json({ roles: result.value }) : refused(c, result.refusal);
  });

  app.get("/organizations/:organizationId/members/:userId/roles", async (c) => {
    const result = await tenant.memberAppRoles(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("userId"),
    );
    return result.ok ? c.json({ roles: result.value }) : refused(c, result.refusal);
  });

  app.post("/organizations/:organizationId/members/:userId/roles", async (c) => {
    const roleId = textField(await c.req.json().catch(() => null), "roleId");
    if (!roleId) {
      return c.json({ error: "invalid_request", detail: "Name the role to grant by its id." }, 400);
    }
    const result = await tenant.grantMemberRole(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("userId"),
      roleId,
    );
    return result.ok ? c.json({ assignment: result.value }, 201) : refused(c, result.refusal);
  });

  app.delete("/organizations/:organizationId/members/:userId/roles/:roleId", async (c) => {
    const result = await tenant.revokeMemberRole(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("userId"),
      c.req.param("roleId"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  });

  app.get("/organizations/:organizationId/invitations", async (c) => {
    const result = await tenant.invitations(authorization(c), c.req.param("organizationId"));
    return result.ok ? c.json({ invitations: result.value }) : refused(c, result.refusal);
  });

  app.post("/organizations/:organizationId/invitations", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const email = textField(body, "email");
    if (!email) {
      return c.json(
        { error: "invalid_request", detail: "An invitation needs the email address to invite." },
        400,
      );
    }
    const result = await tenant.invite(authorization(c), c.req.param("organizationId"), {
      email,
      role: textField(body, "role") || "member",
      return_to: `${deps.appOrigin}/app`,
    });
    return result.ok ? c.json({ outcome: result.value }, 201) : refused(c, result.refusal);
  });

  app.delete("/organizations/:organizationId/invitations/:invitationId", async (c) => {
    const result = await tenant.withdrawInvitation(
      authorization(c),
      c.req.param("organizationId"),
      c.req.param("invitationId"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  });

  app.get("/offers", async (c) => {
    const result = await tenant.offers(authorization(c));
    return result.ok ? c.json(result.value) : refused(c, result.refusal);
  });

  app.post("/offers/:offerId/accept", async (c) => {
    const result = await tenant.acceptOffer(authorization(c), c.req.param("offerId"));
    return result.ok ? c.json(result.value) : refused(c, result.refusal);
  });

  app.get("/projects", async (c) => {
    const user = caller(c);
    if (!user?.permissions.includes(PROJECTS_READ)) {
      return c.json(
        {
          error: "forbidden",
          code: "project_read_forbidden",
          detail: "The permissions claim does not include projects:read.",
        },
        403,
      );
    }
    const memberships = await actingMemberships(c);
    const answering = user.organizationId
      ? memberships.filter((membership) => membership.org_id === user.organizationId)
      : memberships;
    const listed = await Promise.all(
      answering.map((membership) => projects.forOrganization(membership.org_id)),
    );
    return c.json({
      projects: listed.flat(),
      organizationId: answering.length ? (user.organizationId ?? null) : null,
      canCreate: answering.length > 0 && createsProjects(user),
    });
  });

  app.post("/projects", async (c) => {
    const user = caller(c);
    if (!user?.organizationId) {
      return c.json(
        {
          error: "invalid_request",
          code: "organization_required",
          detail:
            "A project is created in the organization the credential acts in, and this one acts in none.",
        },
        400,
      );
    }
    if (!createsProjects(user)) {
      return c.json(
        {
          error: "forbidden",
          code: "project_create_forbidden",
          detail:
            "The permissions claim does not include projects:write in the organization the credential acts in.",
        },
        403,
      );
    }
    const name = textField(await c.req.json().catch(() => null), "name");
    const problem = nameProblem(name);
    if (problem) return refusedName(c, "invalid_project_name", problem);
    return c.json({ project: await projects.create(user.organizationId, name) }, 201);
  });

  app.get("/projects/:projectId", async (c) => {
    if (!caller(c)?.permissions.includes(PROJECTS_READ)) {
      return c.json(
        { error: "forbidden", code: "project_read_forbidden", detail: "Cannot read projects." },
        403,
      );
    }
    const visible = await visibleProject(c);
    if (!visible) return notFound(c, "No such project.");
    const access = await tenant.check(authorization(c), [PROJECTS_READ, PROJECTS_ARCHIVE], {
      type: "organization",
      id: visible.project.organizationId,
    });
    if (!access[PROJECTS_READ]) {
      return c.json(
        { error: "forbidden", code: "project_read_forbidden", detail: "Cannot read this project." },
        403,
      );
    }
    return c.json({ project: visible.project, canArchive: access[PROJECTS_ARCHIVE] === true });
  });

  app.post("/projects/:projectId/archive", async (c) => {
    const visible = await visibleProject(c);
    if (!visible) return notFound(c, "No such project.");
    const results = await tenant.check(authorization(c), [PROJECTS_ARCHIVE], {
      type: "organization",
      id: visible.project.organizationId,
    });
    if (!results[PROJECTS_ARCHIVE]) {
      return c.json(
        {
          error: "forbidden",
          code: "archive_forbidden",
          detail: "The tenant answered live that the caller lacks projects:archive there.",
        },
        403,
      );
    }
    return c.json({ project: await projects.archive(visible.project.id) });
  });

  app.get("/activity", async (c) => {
    const memberships = await actingMemberships(c);
    return c.json({
      webhooksConnected: deps.webhooksConnected,
      activity: await activity.forOrganizations(memberships.map((membership) => membership.org_id)),
    });
  });

  return app;
}
