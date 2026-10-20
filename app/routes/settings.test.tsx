import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderPage, routeArgs, WORKSPACE } from "../../test/render.tsx";
import type { ApiCall, FakeAnswer } from "../../test/route-context.ts";
import { formPost, pageRequest, routeContext } from "../../test/route-context.ts";
import MemberAccess, {
  action as accessAction,
  loader as accessLoader,
  revokeKey,
} from "./member-access.tsx";
import OrganizationNew, { action as createOrganization } from "./organization-new.tsx";
import Settings, { action, loader, refusalCopy } from "./settings.tsx";

const MEMBERS = [
  {
    id: "m1",
    userId: "user-1",
    role: "owner",
    name: "Ada Lovelace",
    email: "ada@example.com",
    acceptedAt: "2026-01-01",
  },
  {
    id: "m2",
    userId: "user-2",
    role: "member",
    name: "Grace Hopper",
    email: "grace@example.com",
    acceptedAt: "2026-01-02",
  },
  {
    id: "m3",
    userId: "user-3",
    role: "member",
    name: "Pending",
    email: "p@example.com",
    acceptedAt: null,
  },
];
const ROLE_OPTIONS = [
  { slug: "owner", name: "Owner" },
  { slug: "admin", name: "Admin" },
  { slug: "member", name: "Member" },
  { id: "role-lead", slug: "project-lead", name: "Project lead" },
];
const INVITATIONS = [
  { id: "inv-1", email: "new@example.com", role: "member", expiresAt: "2999-01-01T00:00:00Z" },
  { id: "inv-2", email: "old@example.com", role: "admin", expiresAt: "2000-01-01T00:00:00Z" },
];
const LOADED_INVITATIONS = [
  { ...INVITATIONS[0], expired: false },
  { ...INVITATIONS[1], expired: true },
];

function organizationApi(overrides: (call: ApiCall) => FakeAnswer | undefined = () => undefined) {
  return routeContext((call) => {
    const answer = overrides(call);
    if (answer) return answer;
    if (call.path === "/api/organizations") {
      return {
        status: 200,
        body: { organizations: WORKSPACE.organizations, activeOrganizationId: "org-1" },
      };
    }
    if (call.path.endsWith("/members")) return { status: 200, body: { members: MEMBERS } };
    if (call.path.endsWith("/invitations"))
      return { status: 200, body: { invitations: INVITATIONS } };
    if (call.path.endsWith("/member-roles")) return { status: 200, body: { roles: ROLE_OPTIONS } };
    return { status: 500, body: {} };
  });
}

describe("refusalCopy", () => {
  it("words each refusal for what was being done, never with the tenant's sentence", () => {
    expect(refusalCopy("remove", { status: 400, body: { code: "self_removal" } })).toContain(
      "remove yourself",
    );
    expect(refusalCopy("delete", { status: 403, body: {} })).toBe("Only an owner can do that.");
    expect(refusalCopy("rename", { status: 404, body: {} })).toBe(
      "You can't manage this organization.",
    );
    expect(refusalCopy("withdraw", { status: 404, body: {} })).toContain("no longer here");
    expect(refusalCopy("invite", { status: 409, body: {} })).toContain("open invitation");
    expect(refusalCopy("rename", { status: 409, body: {} })).toContain("handle is already in use");
    expect(refusalCopy("delete", { status: 409, body: {} })).toContain("can't be deleted");
    expect(refusalCopy("remove", { status: 409, body: {} })).toContain("at least one owner");
    expect(refusalCopy("withdraw", { status: 409, body: {} })).toContain("can't be withdrawn");
    expect(refusalCopy("invite", { status: 429, body: {} })).toContain("Try again in a minute");
    expect(refusalCopy("invite", { status: 400, body: "text" })).toContain("Check the details");
  });
});

describe("settings loader", () => {
  it("reads the roster, and the invitations and roles only a manager may see", async () => {
    const { context } = organizationApi();
    expect(await loader(routeArgs(pageRequest("/app/settings"), context))).toEqual({
      organizationId: "org-1",
      me: "user-1",
      members: MEMBERS,
      invitations: LOADED_INVITATIONS,
      roleOptions: ROLE_OPTIONS,
    });
  });

  it("reads a plain member's 404s as nothing to manage", async () => {
    const { context } = organizationApi((call) =>
      call.path.endsWith("/invitations") || call.path.endsWith("/member-roles")
        ? { status: 404, body: {} }
        : undefined,
    );
    expect(await loader(routeArgs(pageRequest("/app/settings"), context))).toMatchObject({
      invitations: null,
      roleOptions: null,
    });
  });

  it("asks for an organization when the credential acts in none", async () => {
    const { context } = routeContext(() => ({
      status: 200,
      body: { organizations: [], activeOrganizationId: null },
    }));
    expect(await loader(routeArgs(pageRequest("/app/settings"), context))).toEqual({
      organizationId: null,
    });
  });
});

describe("settings action", () => {
  it("invites through the active organization and confirms", async () => {
    const { context, calls } = organizationApi((call) =>
      call.method === "POST" ? { status: 201, body: {} } : undefined,
    );
    expect(
      await action(
        routeArgs(
          formPost("/app/settings", { intent: "invite", email: "new@example.com", role: "admin" }),
          context,
        ),
      ),
    ).toEqual({ intent: "invite", ok: "Invitation sent to new@example.com." });
    expect(calls.at(-1)).toMatchObject({
      path: "/api/organizations/org-1/invitations",
      body: { email: "new@example.com", role: "admin" },
    });
  });

  it.each(["nope", "a@b", "a b@example.com", "@example.com", "ada@", "  "])(
    "refuses %j as an address, on the email field, before calling the API",
    async (email) => {
      const { context, calls } = organizationApi();
      expect(
        await action(routeArgs(formPost("/app/settings", { intent: "invite", email }), context)),
      ).toEqual({
        intent: "invite",
        fieldErrors: { email: "Enter a valid email address." },
      });
      expect(calls.map((call) => call.path)).toEqual(["/api/organizations"]);
    },
  );

  it("invites the address without the spaces around it", async () => {
    const { context, calls } = organizationApi((call) =>
      call.method === "POST" ? { status: 201, body: {} } : undefined,
    );
    expect(
      await action(
        routeArgs(
          formPost("/app/settings", { intent: "invite", email: "  new@example.com " }),
          context,
        ),
      ),
    ).toEqual({ intent: "invite", ok: "Invitation sent to new@example.com." });
    expect(calls.at(-1)?.body).toEqual({ email: "new@example.com", role: "member" });
  });

  it.each([
    [
      "withdraw",
      { invitationId: "inv 1" },
      "DELETE",
      "/api/organizations/org-1/invitations/inv%201",
      204,
      "Invitation withdrawn.",
    ],
    [
      "remove",
      { userId: "user-2" },
      "DELETE",
      "/api/organizations/org-1/members/user-2",
      204,
      "Removed from the organization.",
    ],
    [
      "rename",
      { name: "Acme Inc", slug: "acme", currentName: "Acme", currentSlug: "acme" },
      "PATCH",
      "/api/organizations/org-1",
      200,
      "Organization saved.",
    ],
  ] as const)("runs %s through the API", async (intent, fields, method, path, status, ok) => {
    const { context, calls } = organizationApi((call) =>
      call.method === method ? { status, body: status === 204 ? undefined : {} } : undefined,
    );
    expect(
      await action(routeArgs(formPost("/app/settings", { intent, ...fields }), context)),
    ).toEqual({ intent, ok });
    expect(calls.at(-1)).toMatchObject({ method, path });
  });

  it("words a refusal from the API", async () => {
    const { context } = organizationApi((call) =>
      call.method === "DELETE" ? { status: 400, body: { code: "self_removal" } } : undefined,
    );
    expect(
      await action(
        routeArgs(formPost("/app/settings", { intent: "remove", userId: "user-1" }), context),
      ),
    ).toEqual({
      intent: "remove",
      error: "You can't remove yourself. Ask another owner or administrator.",
    });
  });

  it("sends only what changed, the handle included", async () => {
    const { context, calls } = organizationApi((call) =>
      call.method === "PATCH" ? { status: 200, body: {} } : undefined,
    );
    const rename = (fields: Record<string, string>) =>
      action(
        routeArgs(
          formPost("/app/settings", {
            intent: "rename",
            currentName: "Acme",
            currentSlug: "acme",
            ...fields,
          }),
          context,
        ),
      );
    expect(await rename({ name: "Acme", slug: "acme-inc" })).toEqual({
      intent: "rename",
      ok: "Organization saved.",
    });
    expect(calls.at(-1)?.body).toEqual({ slug: "acme-inc" });
    expect(await rename({ name: "Acme", slug: "acme" })).toEqual({
      intent: "rename",
      error: "Change the name or the handle first.",
    });
    expect(await rename({ name: "Acme", slug: "Acme--Inc" })).toEqual({
      intent: "rename",
      fieldErrors: { slug: "Use lowercase letters, numbers and single hyphens for the handle." },
    });
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
  });

  it("puts a handle already in use on the handle field", async () => {
    const { context } = organizationApi((call) =>
      call.method === "PATCH" ? { status: 409, body: {} } : undefined,
    );
    expect(
      await action(
        routeArgs(
          formPost("/app/settings", {
            intent: "rename",
            name: "Acme",
            slug: "initech",
            currentName: "Acme",
            currentSlug: "acme",
          }),
          context,
        ),
      ),
    ).toEqual({
      intent: "rename",
      fieldErrors: { slug: "This handle is already in use. Choose another." },
    });
  });

  it("checks a new name locally and reads the API's name refusal", async () => {
    const local = organizationApi();
    expect(
      await action(
        routeArgs(
          formPost("/app/settings", { intent: "rename", name: " ", slug: "acme" }),
          local.context,
        ),
      ),
    ).toEqual({
      intent: "rename",
      fieldErrors: { name: "Enter an organization name." },
    });
    const api = organizationApi((call) =>
      call.method === "PATCH"
        ? { status: 400, body: { code: "invalid_organization_name", reason: "hidden_characters" } }
        : undefined,
    );
    expect(
      await action(
        routeArgs(
          formPost("/app/settings", { intent: "rename", name: "Acme Two", slug: "acme" }),
          api.context,
        ),
      ),
    ).toEqual({
      intent: "rename",
      fieldErrors: { name: "Remove line breaks and hidden characters from the name." },
    });
  });

  it("signs in again after deleting the organization it acted in", async () => {
    const { context } = organizationApi((call) =>
      call.method === "DELETE" ? { status: 204 } : undefined,
    );
    const response = (await action(
      routeArgs(formPost("/app/settings", { intent: "delete" }), context),
    )) as Response;
    expect(response.headers.get("location")).toBe("/auth/login?return_to=%2Fapp%2Fprojects");
  });

  it("refuses an unknown intent and asks for an organization when none is active", async () => {
    const { context } = organizationApi();
    expect(
      await action(routeArgs(formPost("/app/settings", { intent: "explode" }), context)),
    ).toMatchObject({
      error: expect.stringContaining("didn't work"),
    });
    const none = routeContext(() => ({
      status: 200,
      body: { organizations: [], activeOrganizationId: null },
    }));
    expect(
      await action(routeArgs(formPost("/app/settings", { intent: "invite" }), none.context)),
    ).toEqual({
      intent: "invite",
      error: "Choose an organization first.",
    });
  });
});

describe("Settings page", () => {
  const data = {
    organizationId: "org-1",
    me: "user-1",
    members: MEMBERS,
    invitations: LOADED_INVITATIONS,
    roleOptions: ROLE_OPTIONS,
  };

  it("lets a manager remove and grant access to others, never themself", async () => {
    renderPage(Settings, { loaderData: data });
    const members = screen.getByRole("region", { name: "Members" });
    expect(within(members).getByText("Ada Lovelace (you)")).toBeInTheDocument();
    expect(
      within(members).queryByRole("link", { name: "Remove Ada Lovelace" }),
    ).not.toBeInTheDocument();
    expect(
      within(members).queryByRole("link", { name: "App access for Ada Lovelace" }),
    ).not.toBeInTheDocument();
    expect(within(members).getByRole("link", { name: "Remove Grace Hopper" })).toHaveAttribute(
      "href",
      "/app/page?confirm=remove-user-2",
    );
    expect(
      within(members).getByRole("link", { name: "App access for Grace Hopper" }),
    ).toHaveAttribute("href", "/app/settings/members/user-2");
    expect(within(members).queryByText("Pending")).not.toBeInTheDocument();
  });

  it("lists each person once, with every role they hold, highest tier first", async () => {
    renderPage(Settings, {
      loaderData: {
        ...data,
        members: [
          ...MEMBERS,
          {
            id: "m4",
            userId: "user-4",
            role: "member",
            name: "Linus",
            email: null,
            acceptedAt: "x",
          },
          {
            id: "m5",
            userId: "user-4",
            role: "owner",
            name: "Linus",
            email: null,
            acceptedAt: "x",
          },
        ],
      },
    });
    const members = screen.getByRole("region", { name: "Members" });
    expect(within(members).getAllByText("Linus")).toHaveLength(1);
    expect(within(members).getByText("Owner, Member")).toBeInTheDocument();
  });

  it("asks before removing a person, naming who and what they lose", async () => {
    renderPage(Settings, { loaderData: data }, { path: "/app/page?confirm=remove-user-2" });
    const dialog = screen.getByRole("dialog", { name: "Remove Grace Hopper?" });
    expect(dialog).toHaveAccessibleDescription(
      "They lose every role they hold in Acme right away. You can invite them again later.",
    );
    expect(within(dialog).getByRole("button", { name: "Remove member" })).toHaveAttribute(
      "value",
      "user-2",
    );
    expect(within(dialog).getByRole("link", { name: "Cancel" })).toHaveAttribute(
      "href",
      "/app/page",
    );
  });

  it("asks before withdrawing an invitation and before deleting the organization", async () => {
    renderPage(Settings, { loaderData: data }, { path: "/app/page?confirm=withdraw-inv-1" });
    expect(
      screen.getByRole("dialog", { name: "Withdraw the invitation to new@example.com?" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw invitation" })).toHaveAttribute(
      "value",
      "inv-1",
    );
  });

  it("asks an owner before deleting the organization", async () => {
    renderPage(Settings, { loaderData: data }, { path: "/app/page?confirm=delete" });
    expect(screen.getByRole("dialog", { name: "Delete Acme?" })).toHaveAccessibleDescription(
      "Its members lose access, its invitations stop working, and this cannot be undone.",
    );
    expect(screen.getByRole("button", { name: "Delete organization" })).toHaveAttribute(
      "value",
      "delete",
    );
  });

  it("never offers an admin the removal of an owner", async () => {
    renderPage(
      Settings,
      {
        loaderData: {
          ...data,
          me: "user-2",
          members: [
            ...MEMBERS,
            {
              id: "m6",
              userId: "user-6",
              role: "member",
              name: "Hedy",
              email: null,
              acceptedAt: "x",
            },
          ],
        },
      },
      {
        workspace: {
          ...WORKSPACE,
          activeOrganization: { id: "org-1", slug: "acme", name: "Acme", roles: ["admin"] },
        },
      },
    );
    const members = screen.getByRole("region", { name: "Members" });
    expect(
      within(members).queryByRole("link", { name: "Remove Ada Lovelace" }),
    ).not.toBeInTheDocument();
    expect(within(members).getByRole("link", { name: "Remove Hedy" })).toBeInTheDocument();
  });

  it("lets a manager rename the organization and change its handle", async () => {
    renderPage(Settings, { loaderData: data });
    const organization = screen.getByRole("region", { name: "Organization" });
    expect(within(organization).getByLabelText("Organization name")).toHaveValue("Acme");
    expect(within(organization).getByLabelText("Handle")).toHaveValue("acme");
    expect(within(organization).getByRole("button", { name: "Save changes" })).toBeInTheDocument();
  });

  it("offers the built-in tiers an owner may invite with, and marks expired invitations", async () => {
    renderPage(Settings, { loaderData: data });
    const invitations = screen.getByRole("region", { name: "Invitations" });
    const options = within(invitations)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["Owner", "Admin", "Member"]);
    expect(within(invitations).getByText(/old@example.com · Admin · Expired/)).toBeInTheDocument();
    expect(within(invitations).getByText("new@example.com · Member")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Delete organization" })).toBeInTheDocument();
  });

  it("keeps the owner tier and deletion away from an admin", async () => {
    renderPage(
      Settings,
      { loaderData: data },
      {
        workspace: {
          ...WORKSPACE,
          activeOrganization: { id: "org-1", slug: "acme", name: "Acme", roles: ["admin"] },
        },
      },
    );
    const invitations = screen.getByRole("region", { name: "Invitations" });
    expect(
      within(invitations)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Admin", "Member"]);
    expect(screen.queryByRole("link", { name: "Delete organization" })).not.toBeInTheDocument();
  });

  it("shows a plain member the roster and the organization read-only, and nothing to manage", async () => {
    renderPage(
      Settings,
      { loaderData: { ...data, me: "user-2", invitations: null, roleOptions: null } },
      {
        workspace: {
          ...WORKSPACE,
          activeOrganization: { id: "org-1", slug: "acme", name: "Acme", roles: ["member"] },
        },
      },
    );
    expect(screen.queryByRole("region", { name: "Invitations" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Remove|App access|Delete/ }),
    ).not.toBeInTheDocument();
    const organization = screen.getByRole("region", { name: "Organization" });
    expect(within(organization).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(organization).getByText("acme")).toBeInTheDocument();
  });

  it("shows the result of the last change beside the form that made it", async () => {
    renderPage(Settings, {
      loaderData: data,
      actionData: { intent: "invite", ok: "Invitation sent to x@example.com." },
    });
    expect(
      within(screen.getByRole("region", { name: "Invitations" })).getByText(
        "Invitation sent to x@example.com.",
      ),
    ).toBeVisible();
  });

  it("ties an invitation's address error to the email field and moves focus there", async () => {
    renderPage(Settings, {
      loaderData: data,
      actionData: { intent: "invite", fieldErrors: { email: "Enter a valid email address." } },
    });
    const email = screen.getByLabelText("Email address");
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(email).toHaveAttribute("maxlength", "254");
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
    await waitFor(() => expect(email).toHaveFocus());
    expect(screen.getByLabelText("Handle")).not.toHaveAttribute("aria-invalid");
  });

  it("ties a rename's errors to the name and handle fields, focusing the first", async () => {
    renderPage(Settings, {
      loaderData: data,
      actionData: {
        intent: "rename",
        fieldErrors: { slug: "This handle is already in use. Choose another." },
      },
    });
    const handle = screen.getByLabelText("Handle");
    expect(handle).toHaveAccessibleDescription(
      "Lowercase letters, numbers and single hyphens. This handle is already in use. Choose another.",
    );
    await waitFor(() => expect(handle).toHaveFocus());
    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
  });

  it("asks for an organization when none is active", async () => {
    renderPage(Settings, { loaderData: { organizationId: null } });
    expect(screen.getByText("No organization chosen")).toBeInTheDocument();
  });
});

const NAMES = { roleName: "Project lead", memberName: "Grace Hopper" };

describe("member access", () => {
  it("lists the roles held and the application roles left to grant", async () => {
    const { context, calls } = organizationApi((call) =>
      call.path.endsWith("/members/user-2/roles")
        ? { status: 200, body: { roles: [{ id: "role-x", slug: "other", name: "Other" }] } }
        : undefined,
    );
    expect(
      await accessLoader(
        routeArgs(pageRequest("/app/settings/members/user-2"), context, { userId: "user-2" }),
      ),
    ).toEqual({
      canManage: true,
      memberName: "Grace Hopper",
      held: [{ id: "role-x", slug: "other", name: "Other" }],
      grantable: [{ id: "role-lead", slug: "project-lead", name: "Project lead" }],
    });
    expect(calls.map((call) => call.path)).toContain(
      "/api/organizations/org-1/members/user-2/roles",
    );
  });

  it("tells a member who manages nothing here so, without asking for the roles", async () => {
    const { context, calls } = organizationApi((call) =>
      call.path === "/api/organizations"
        ? {
            status: 200,
            body: { organizations: WORKSPACE.organizations, activeOrganizationId: "org-2" },
          }
        : undefined,
    );
    expect(
      await accessLoader(
        routeArgs(pageRequest("/app/settings/members/user-2"), context, { userId: "user-2" }),
      ),
    ).toEqual({ canManage: false, organizationName: "Initech" });
    expect(calls.map((call) => call.path)).toEqual(["/api/organizations"]);
  });

  it("grants and revokes through the API", async () => {
    const grant = organizationApi((call) =>
      call.method === "POST" ? { status: 201, body: {} } : undefined,
    );
    expect(
      await accessAction(
        routeArgs(
          formPost("/x", { intent: "grant", roleId: "role-lead", ...NAMES }),
          grant.context,
          { userId: "user-2" },
        ),
      ),
    ).toEqual({ ok: "Granted Project lead to Grace Hopper." });
    expect(grant.calls.at(-1)).toMatchObject({
      path: "/api/organizations/org-1/members/user-2/roles",
      body: { roleId: "role-lead" },
    });
    const revoke = organizationApi((call) =>
      call.method === "DELETE" ? { status: 204 } : undefined,
    );
    expect(
      await accessAction(
        routeArgs(
          formPost("/x", { intent: "revoke", roleId: "role-lead", ...NAMES }),
          revoke.context,
          { userId: "user-2" },
        ),
      ),
    ).toEqual({ ok: "Revoked Project lead from Grace Hopper." });
    expect(revoke.calls.at(-1)?.path).toBe(
      "/api/organizations/org-1/members/user-2/roles/role-lead",
    );
  });

  it.each([
    ["grant", 403, "You cannot grant Project lead. Ask an owner."],
    ["revoke", 403, "You cannot revoke Project lead. Ask an owner."],
    [
      "grant",
      404,
      "Grace Hopper is no longer a member here, or Project lead is no longer available.",
    ],
    [
      "revoke",
      404,
      "Grace Hopper no longer holds Project lead, or you can no longer manage members here.",
    ],
    ["grant", 500, "Could not grant Project lead. Please try again."],
    ["revoke", 500, "Could not revoke Project lead. Please try again."],
  ] as const)("words a %s answered %i by naming the role", async (intent, status, error) => {
    const { context } = organizationApi((call) =>
      call.method === "POST" || call.method === "DELETE" ? { status, body: {} } : undefined,
    );
    expect(
      await accessAction(
        routeArgs(formPost("/x", { intent, roleId: "role-lead", ...NAMES }), context, {
          userId: "user-2",
        }),
      ),
    ).toEqual({ error });
  });

  it("revokes a built-in role another surface placed by its slug", async () => {
    const { context, calls } = organizationApi((call) =>
      call.method === "DELETE" ? { status: 204 } : undefined,
    );
    expect(
      await accessAction(
        routeArgs(
          formPost("/x", {
            intent: "revoke",
            roleId: "admin",
            roleName: "Admin",
            memberName: "Grace Hopper",
          }),
          context,
          { userId: "user-2" },
        ),
      ),
    ).toEqual({ ok: "Revoked Admin from Grace Hopper." });
    expect(calls.at(-1)?.path).toBe("/api/organizations/org-1/members/user-2/roles/admin");
    expect(revokeKey({ id: null, builtInRole: "admin", slug: "admin", name: "Admin" })).toBe(
      "admin",
    );
    expect(revokeKey({ id: "r1", builtInRole: null, slug: "x", name: "X" })).toBe("r1");
  });

  it("shows a member who manages nothing here who can, and offers no roles", async () => {
    renderPage(MemberAccess, {
      loaderData: { canManage: false, organizationName: "Initech" },
    });
    expect(
      screen.getByRole("heading", { name: "You cannot manage app access in Initech" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Ask an owner or admin to change what a teammate can do."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to settings" })).toHaveAttribute(
      "href",
      "/app/settings",
    );
  });

  it("sends the role's and the member's names with a grant and a revoke", async () => {
    renderPage(
      MemberAccess,
      {
        loaderData: {
          canManage: true,
          memberName: "Grace Hopper",
          held: [{ id: "role-x", slug: "other", name: "Other" }],
          grantable: [{ id: "role-lead", slug: "project-lead", name: "Project lead" }],
        },
      },
      { path: "/app/page?confirm=revoke-role-x" },
    );
    const hidden = (form: Element | null) =>
      Object.fromEntries(
        [...(form?.querySelectorAll<HTMLInputElement>("input[type=hidden]") ?? [])].map((input) => [
          input.name,
          input.value,
        ]),
      );
    expect(hidden(screen.getByRole("dialog").querySelector("form"))).toEqual({
      intent: "revoke",
      roleName: "Other",
      memberName: "Grace Hopper",
    });
    expect(
      hidden(screen.getByRole("button", { name: "Grant Project lead" }).closest("form")),
    ).toEqual({ intent: "grant", roleName: "Project lead", memberName: "Grace Hopper" });
  });

  it("renders grant and remove buttons for application roles", async () => {
    renderPage(MemberAccess, {
      loaderData: {
        canManage: true,
        memberName: "Grace Hopper",
        held: [
          { id: "role-x", slug: "other", name: "Other" },
          { id: null, builtInRole: "admin", slug: "admin", name: "Admin" },
          { id: null, builtInRole: null, slug: "odd", name: "Odd" },
        ],
        grantable: [{ id: "role-lead", slug: "project-lead", name: "Project lead" }],
      },
      actionData: { ok: "Access granted." },
    });
    expect(screen.getByRole("link", { name: "Revoke Other from Grace Hopper" })).toHaveAttribute(
      "href",
      "/app/page?confirm=revoke-role-x",
    );
    expect(screen.getByRole("link", { name: "Revoke Admin from Grace Hopper" })).toHaveAttribute(
      "href",
      "/app/page?confirm=revoke-admin",
    );
    expect(screen.queryByRole("link", { name: /Revoke Odd/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Grant Project lead" })).toHaveAttribute(
      "value",
      "role-lead",
    );
    expect(screen.getByText("Access granted.")).toBeVisible();
  });
});

describe("new organization", () => {
  const post = (fields: Record<string, string>) => formPost("/app/organizations/new", fields);

  it("creates the organization and signs in acting in it", async () => {
    const { context, calls } = routeContext(() => ({
      status: 201,
      body: { organization: { id: "org-new" } },
    }));
    const response = (await createOrganization(
      routeArgs(post({ name: "Acme", slug: "acme" }), context),
    )) as Response;
    expect(calls[0]).toMatchObject({
      method: "POST",
      path: "/api/organizations",
      body: { name: "Acme", slug: "acme" },
    });
    expect(response.headers.get("location")).toBe(
      `/auth/login?${new URLSearchParams({ organization: "org-new", return_to: "/app/settings" })}`,
    );
  });

  it("checks the name and handle before calling the API", async () => {
    const { context, calls } = routeContext(() => ({ status: 201 }));
    expect(await createOrganization(routeArgs(post({ name: "", slug: "acme" }), context))).toEqual({
      nameError: "Enter an organization name.",
    });
    expect(
      await createOrganization(routeArgs(post({ name: "Acme", slug: "Acme--Inc" }), context)),
    ).toEqual({
      slugError: "Use lowercase letters, numbers and single hyphens.",
    });
    expect(calls).toEqual([]);
  });

  it("words each refusal the API can give", async () => {
    const cases = [
      [{ status: 409, body: {} }, { slugError: "That handle is taken. Choose another." }],
      [
        { status: 400, body: { code: "invalid_organization_name", reason: "too_long" } },
        { nameError: "Use a name of 100 characters or fewer." },
      ],
      [
        { status: 400, body: {} },
        { slugError: "Use lowercase letters, numbers and single hyphens." },
      ],
      [
        { status: 429, body: {} },
        { error: "Your account can't create an organization right now." },
      ],
    ] as const;
    for (const [answer, expected] of cases) {
      const { context } = routeContext(() => answer);
      expect(
        await createOrganization(routeArgs(post({ name: "Acme", slug: "acme" }), context)),
      ).toEqual(expected);
    }
  });

  it("renders the form with its refusals", async () => {
    renderPage(OrganizationNew, {
      actionData: { slugError: "That handle is taken. Choose another.", error: "Nope." },
    });
    expect(screen.getByLabelText("Handle")).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(screen.getByLabelText("Handle")).toHaveFocus());
    expect(screen.getByText("Nope.")).toBeVisible();
  });
});
