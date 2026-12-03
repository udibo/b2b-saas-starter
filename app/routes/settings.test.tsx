import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { renderPage, routeArgs, WORKSPACE } from "../../test/render.tsx";
import type { ApiCall, FakeAnswer } from "../../test/route-context.ts";
import { formPost, pageRequest, routeContext } from "../../test/route-context.ts";
import { requestContext } from "../context.ts";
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
const OFFERS = [
  {
    id: "m4",
    userId: "user-4",
    role: "admin",
    name: "Kai Moana",
    email: "kai@example.com",
    acceptedAt: null,
  },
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
    if (call.path.endsWith("/members?status=pending"))
      return { status: 200, body: { members: OFFERS } };
    if (call.path.endsWith("/members")) return { status: 200, body: { members: MEMBERS } };
    if (call.path.endsWith("/invitations"))
      return { status: 200, body: { invitations: INVITATIONS } };
    if (call.path.endsWith("/member-roles") || call.path.endsWith("/member-roles?scope=app"))
      return { status: 200, body: { roles: ROLE_OPTIONS } };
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
    expect(refusalCopy("remove", { status: 404, body: null })).toContain("no longer here");
    expect(refusalCopy("withdraw-offer", { status: 404, body: {} })).toContain("no longer here");
    expect(refusalCopy("withdraw-offer", { status: 409, body: {} })).toBe(
      "They already accepted, so there is no offer to withdraw.",
    );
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
      offers: OFFERS,
      roleOptions: ROLE_OPTIONS,
    });
  });

  it("requests each organization resource and leaves invitations valid through their expiry instant", async () => {
    const expiry = "2030-02-01T00:00:00.000Z";
    using now = vi.spyOn(Date, "now");
    now.mockReturnValue(Date.parse(expiry));
    const { context, calls } = organizationApi((call) =>
      call.path.endsWith("/invitations")
        ? { status: 200, body: { invitations: [{ ...INVITATIONS[0], expiresAt: expiry }] } }
        : undefined,
    );
    const state = context.get(requestContext);
    context.set(requestContext, { ...state, session: { isAuthenticated: false, user: null } });
    expect(await loader(routeArgs(pageRequest("/app/settings"), context))).toMatchObject({
      me: "",
      invitations: [{ expiresAt: expiry, expired: false }],
    });
    expect(calls.map(({ path }) => path).sort()).toEqual([
      "/api/organizations",
      "/api/organizations/org-1/invitations",
      "/api/organizations/org-1/member-roles",
      "/api/organizations/org-1/members",
      "/api/organizations/org-1/members?status=pending",
    ]);
  });

  it("reads a plain member's 404s as nothing to manage", async () => {
    const { context } = organizationApi((call) =>
      call.path.endsWith("/invitations") ||
      call.path.endsWith("/member-roles") ||
      call.path.endsWith("?status=pending")
        ? { status: 404, body: {} }
        : undefined,
    );
    expect(await loader(routeArgs(pageRequest("/app/settings"), context))).toMatchObject({
      invitations: null,
      offers: null,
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
  it("sends a person whose session ended while saving back to sign-in", async () => {
    const { context } = organizationApi((call) =>
      call.method === "POST" ? { status: 401, body: null } : undefined,
    );
    const refused = action(
      routeArgs(formPost("/app/settings", { intent: "invite", email: "a@example.com" }), context),
    );
    await expect(refused).rejects.toMatchObject({ status: 302 });
  });

  it.each([
    ["invite", { email: "ada@example.com" }],
    ["withdraw", { invitationId: "i1" }],
    ["withdraw-offer", { userId: "user-4", role: "admin" }],
    ["delete", {}],
  ] as const)("does not confirm %s for an unexpected successful status", async (intent, fields) => {
    const { context } = organizationApi((call) =>
      call.method === "GET" ? undefined : { status: 200, body: {} },
    );
    expect(
      await action(routeArgs(formPost("/app/settings", { ...fields, intent }), context)),
    ).toEqual({ intent, error: "That didn't work. Check the details and try again." });
  });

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

  it.each([
    "nope",
    "a@b",
    "a b@example.com",
    "@example.com",
    "ada@",
    "ada@example.com extra",
    "  ",
  ])("refuses %j as an address, on the email field, before calling the API", async (email) => {
    const { context, calls } = organizationApi();
    expect(
      await action(routeArgs(formPost("/app/settings", { intent: "invite", email }), context)),
    ).toEqual({
      intent: "invite",
      fieldErrors: { email: "Enter a valid email address." },
    });
    expect(calls.map((call) => call.path)).toEqual(["/api/organizations"]);
  });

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
      "withdraw-offer",
      { userId: "user 4", role: "admin" },
      "DELETE",
      "/api/organizations/org-1/offers/user%204/admin",
      204,
      "Offer withdrawn.",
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

  it("rejects a handle with a trailing separator and reports a generic rename refusal at the form", async () => {
    const { context, calls } = organizationApi((call) =>
      call.method === "PATCH" ? { status: 403, body: null } : undefined,
    );
    const rename = (slug: string) =>
      action(
        routeArgs(
          formPost("/app/settings", {
            intent: "rename",
            name: "Acme Team",
            slug,
          }),
          context,
        ),
      );
    expect(await rename("acme-")).toMatchObject({ fieldErrors: { slug: expect.any(String) } });
    expect(calls.filter(({ method }) => method === "PATCH")).toHaveLength(0);
    expect(await rename("acme-team")).toEqual({
      intent: "rename",
      error: "Only an owner can do that.",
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
      intent: "invite",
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
    offers: [],
    roleOptions: ROLE_OPTIONS,
  };

  it("lists an offer to an existing account as not joined yet, with its own withdrawal", () => {
    renderPage(
      Settings,
      { loaderData: { ...data, invitations: [], offers: OFFERS } },
      { path: "/app/page?confirm=withdraw-offer-m4" },
    );
    const invitations = screen.getByRole("region", { name: "Invitations" });
    expect(
      within(invitations).getByText(/Kai Moana \(kai@example.com\) · Admin · Not joined yet/),
    ).toBeVisible();
    expect(within(invitations).queryByText("No open invitations.")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", {
      name: "Withdraw the Admin offer to kai@example.com?",
    });
    expect(dialog.querySelector('input[name="intent"]')).toHaveValue("withdraw-offer");
    expect(within(dialog).getByRole("button", { name: "Withdraw offer" })).toHaveAttribute(
      "value",
      "user-4",
    );
    expect(dialog.querySelector('input[name="role"]')).toHaveValue("admin");
    expect(
      within(invitations).getByRole("link", {
        name: "Withdraw the Admin offer to kai@example.com",
      }),
    ).toHaveAttribute("href", "/app/page?confirm=withdraw-offer-m4");
  });

  it("names an offer to an account with no email by the person's name alone", () => {
    renderPage(Settings, {
      loaderData: { ...data, invitations: [], offers: [{ ...OFFERS[0], email: null }] },
    });
    const invitations = screen.getByRole("region", { name: "Invitations" });
    expect(within(invitations).getByRole("listitem")).toHaveTextContent(
      /^Kai Moana · Admin · Not joined yet/,
    );
    expect(
      within(invitations).getByRole("link", { name: "Withdraw the Admin offer to Kai Moana" }),
    ).toBeVisible();
  });

  it("lists only the invitations when the offers could not be read", () => {
    renderPage(Settings, { loaderData: { ...data, offers: null } });
    const invitations = screen.getByRole("region", { name: "Invitations" });
    expect(within(invitations).getAllByRole("listitem")).toHaveLength(INVITATIONS.length);
  });

  it("says nothing is open when there are no invitations and the offers could not be read", () => {
    renderPage(Settings, { loaderData: { ...data, invitations: [], offers: null } });
    expect(screen.getByText("No open invitations.")).toBeVisible();
  });

  it("shows an empty invitation list, the selected organization's edit defaults and its current slug", () => {
    const { container } = renderPage(Settings, { loaderData: { ...data, invitations: [] } });
    expect(screen.getByText("No open invitations.")).toBeVisible();
    expect(container.querySelector('input[name="currentName"]')).toHaveValue("Acme");
    expect(container.querySelector('input[name="currentSlug"]')).toHaveValue("acme");
  });

  it("keeps the roster and edit form usable when the workspace no longer lists the selected organization", () => {
    const { container } = renderPage(
      Settings,
      {
        loaderData: { ...data, roleOptions: null },
      },
      {
        workspace: { ...WORKSPACE, activeOrganization: null },
        path: "/app/page?confirm=remove-user-2",
      },
    );
    expect(screen.getByRole("heading", { name: "Settings" })).toBeVisible();
    expect(
      screen.getByRole("dialog", { name: "Remove Grace Hopper?" }),
    ).toHaveAccessibleDescription(
      "They lose every role they hold in this organization right away. You can invite them again later.",
    );
    expect(screen.getByLabelText("Role").querySelectorAll("option")).toHaveLength(0);
    expect(screen.getByLabelText("Organization name")).toHaveValue("");
    expect(screen.getByLabelText("Handle")).toHaveValue("");
    expect(container.querySelector('input[name="currentName"]')).toHaveValue("");
    expect(container.querySelector('input[name="currentSlug"]')).toHaveValue("");
    expect(screen.queryByRole("link", { name: "Delete organization" })).not.toBeInTheDocument();
  });

  it("keeps the read-only organization details empty if the workspace no longer lists it", () => {
    renderPage(
      Settings,
      { loaderData: { ...data, invitations: null } },
      { workspace: { ...WORKSPACE, activeOrganization: null } },
    );
    const org = within(screen.getByRole("region", { name: "Organization" }));
    expect(org.getByText("Name").nextElementSibling).toBeEmptyDOMElement();
    expect(org.getByText("Handle").nextElementSibling).toBeEmptyDOMElement();
  });

  it("displays the email, built-in tiers in rank order, and unlisted roles by slug", () => {
    const roles = ["project-lead", "member", "admin", "owner"];
    renderPage(Settings, {
      loaderData: {
        ...data,
        roleOptions: ROLE_OPTIONS.filter((r) => r.slug !== "project-lead"),
        members: roles.map((role, i) => ({ ...MEMBERS[1], id: String(i), role })),
      },
    });
    expect(
      screen.getByText("grace@example.com · Owner, Admin, Member, project-lead"),
    ).toBeVisible();
  });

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
    expect(dialog.querySelector('input[name="intent"]')).toHaveValue("remove");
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
    expect(
      screen.getByRole("link", { name: "Withdraw the invitation to new@example.com" }),
    ).toBeVisible();
    expect(screen.getByRole("dialog").querySelector('input[name="intent"]')).toHaveValue(
      "withdraw",
    );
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

  it("shows a refusal once, beside the matching form", () => {
    renderPage(Settings, {
      loaderData: data,
      actionData: { intent: "remove", error: "Removal was refused." },
    });
    expect(screen.getAllByText("Removal was refused.")).toHaveLength(1);
    expect(
      within(screen.getByRole("region", { name: "Members" })).getByText("Removal was refused."),
    ).toBeVisible();
  });

  it("leaves forms clear when there is no action result", () => {
    renderPage(Settings, { loaderData: data, actionData: null });
    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
    expect(
      screen.getByRole("heading", { name: "Invite a teammate" }).nextElementSibling?.tagName,
    ).toBe("FORM");
  });

  it("keeps validation on its own form and displays only text errors", () => {
    renderPage(Settings, {
      loaderData: data,
      actionData: {
        intent: "rename",
        fieldErrors: { name: "Choose a different name.", slug: 123, email: "For another form" },
      },
    });
    expect(screen.getByLabelText("Organization name")).toHaveAccessibleDescription(
      "Choose a different name.",
    );
    expect(screen.getByLabelText("Handle")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("heading", { name: "Organization" }).nextElementSibling?.tagName).toBe(
      "FORM",
    );
  });

  it("handles a result without a field-error object", () => {
    renderPage(Settings, { loaderData: data, actionData: { intent: "invite", fieldErrors: null } });
    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
    expect(
      screen.getByRole("heading", { name: "Invite a teammate" }).nextElementSibling?.tagName,
    ).toBe("FORM");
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
  it("asks for a new sign-in if a role change receives an expired session", async () => {
    const { context } = organizationApi((call) =>
      call.method === "POST" ? { status: 401 } : undefined,
    );
    const request = formPost("/app/settings/members/user-2", { intent: "grant", roleId: "r1" });
    await expect(
      accessAction(routeArgs(request, context, { userId: "user-2" })),
    ).rejects.toMatchObject({
      status: 302,
    });
  });

  it("names the role and member generically when the form omits their display labels", async () => {
    const { context } = organizationApi((call) =>
      call.method === "POST" ? { status: 201 } : undefined,
    );
    expect(
      await accessAction(
        routeArgs(
          formPost("/app/settings/members/user-2", { intent: "grant", roleId: "r1" }),
          context,
          { userId: "user-2" },
        ),
      ),
    ).toEqual({ ok: "Granted that role to This member." });
  });

  it("keeps each built-in role's revoke link when the role list changes order", () => {
    const roles = [
      { id: null, builtInRole: "admin", slug: "admin", name: "Admin" },
      { id: null, builtInRole: "member", slug: "member", name: "Member" },
    ];
    function ReorderedRoles(props: Parameters<typeof MemberAccess>[0]) {
      const [reversed, setReversed] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setReversed(true)}>
            Reorder roles
          </button>
          <MemberAccess
            {...props}
            loaderData={{
              canManage: true,
              memberName: "Grace",
              held: reversed ? [...roles].reverse() : roles,
              grantable: [],
            }}
          />
        </>
      );
    }
    renderPage(ReorderedRoles, {});
    const admin = screen.getByRole("link", { name: "Revoke Admin from Grace" });
    fireEvent.click(screen.getByRole("button", { name: "Reorder roles" }));
    expect(screen.getByRole("link", { name: "Revoke Admin from Grace" })).toBe(admin);
  });

  it("answers not found when the active organization is absent from the list", async () => {
    const { context, calls } = routeContext(() => ({
      status: 200,
      body: { activeOrganizationId: "missing", organizations: WORKSPACE.organizations },
    }));
    await expect(
      accessLoader(routeArgs(pageRequest("/x"), context, { userId: "missing" })),
    ).rejects.toMatchObject({ init: { status: 404 } });
    expect(calls.map((call) => call.path)).toEqual(["/api/organizations"]);
  });

  it("recognizes an admin alongside another role and lists only unassigned application roles", async () => {
    const held = { id: "role-lead", slug: "project-lead", name: "Project lead" };
    const { context } = organizationApi((call) => {
      if (call.path === "/api/organizations")
        return {
          status: 200,
          body: {
            activeOrganizationId: "org-1",
            organizations: [{ id: "org-1", name: "Acme", roles: ["member", "admin"] }],
          },
        };
      if (call.path.endsWith("/member-roles?scope=app"))
        return {
          status: 200,
          body: {
            roles: [
              held,
              { id: "role-reader", slug: "reader", name: "Reader" },
              { slug: "owner", name: "Owner" },
            ],
          },
        };
      if (call.path.endsWith("/roles")) return { status: 200, body: { roles: [held] } };
      return undefined;
    });
    expect(
      await accessLoader(routeArgs(pageRequest("/x"), context, { userId: "missing" })),
    ).toEqual({
      canManage: true,
      memberName: "This member",
      held: [held],
      grantable: [{ id: "role-reader", slug: "reader", name: "Reader" }],
    });
  });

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
    expect(
      calls.map((call) => call.path),
      "the picker asks for this app's roles only",
    ).toContain("/api/organizations/org-1/member-roles?scope=app");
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

  it("shows a member with no app roles, no roles available to grant, and an action refusal", () => {
    renderPage(MemberAccess, {
      loaderData: { canManage: true, memberName: "Grace Hopper", held: [], grantable: [] },
      actionData: { error: "Access changed." },
    });
    expect(screen.getByText("No roles yet.")).toBeVisible();
    expect(screen.getByText("There are no more roles to grant.")).toBeVisible();
    expect(screen.getByText("Access changed.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Grant / })).toBeNull();
  });

  it("names the role and the affected member in the revoke confirmation", () => {
    renderPage(
      MemberAccess,
      {
        loaderData: {
          canManage: true,
          memberName: "Grace Hopper",
          held: [{ id: "role-x", slug: "editor", name: "Editor" }],
          grantable: [],
        },
      },
      { path: "/app/page?confirm=revoke-role-x" },
    );
    const dialog = screen.getByRole("dialog", { name: "Revoke Editor from Grace Hopper?" });
    expect(dialog).toHaveAccessibleDescription(
      "Grace Hopper loses what Editor allows here right away.",
    );
    expect(dialog.querySelector('[name="roleId"]')).toHaveValue("role-x");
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
      routeArgs(post({ name: "Acme", slug: "acme-team" }), context),
    )) as Response;
    expect(calls[0]).toMatchObject({
      method: "POST",
      path: "/api/organizations",
      body: { name: "Acme", slug: "acme-team" },
    });
    expect(response.headers.get("location")).toBe(
      `/auth/login?${new URLSearchParams({ organization: "org-new", return_to: "/app/settings" })}`,
    );
  });

  it.each(["acme-", "-acme", "acme--team", "acme-team.", "two-Words"])(
    "refuses the invalid handle %s before calling the tenant",
    async (slug) => {
      const { context, calls } = routeContext(() => ({ status: 201 }));
      expect(await createOrganization(routeArgs(post({ name: "Acme", slug }), context))).toEqual({
        slugError: "Use lowercase letters, numbers and single hyphens.",
      });
      expect(calls).toEqual([]);
    },
  );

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
        { status: 403, body: {} },
        { error: "Your account can't create an organization right now." },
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

  it("opens the organization form before any validation has occurred", () => {
    renderPage(OrganizationNew, {});
    expect(screen.getByRole("textbox", { name: "Name" })).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("textbox", { name: "Handle" })).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("button", { name: "Create organization" })).toBeEnabled();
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
