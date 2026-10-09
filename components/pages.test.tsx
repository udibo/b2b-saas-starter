import { AppContext } from "./app-context.tsx";
import "@udibo/juniper/utils/global-jsdom";
import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import {
  act,
  configure,
  fireEvent,
  render,
  type RenderResult,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { AppShell } from "@/components/app-shell.tsx";
import type { ApiAnswer } from "@/api-client.ts";
import { type ApiClient, ApiContext } from "./api-context.ts";
import { LiveRegion } from "./ui.tsx";
import { type Workspace, WorkspaceContext } from "./workspace-context.tsx";
import Projects from "@/routes/app/projects/index.tsx";
import { ProjectDetailView } from "@/routes/app/projects/[projectId].tsx";
import NewProject from "@/routes/app/projects/new.tsx";
import Activity from "@/routes/app/activity.tsx";
import Members from "@/routes/app/settings/members/index.tsx";
import {
  type HeldRole,
  MemberAccessView,
  type RoleOption,
} from "@/routes/app/settings/members/[userId].tsx";
import OrganizationSettings from "@/routes/app/settings/organization.tsx";
import NewOrganization from "@/routes/app/organizations/new.tsx";
import Invitation, { InvitationOffers } from "@/routes/invitation.tsx";
import type { SessionState } from "@udibo/oauth2/client";
import { OAuth2Provider } from "@udibo/oauth2/react";
import { browserClient } from "@/oauth2/browser-client.ts";

configure({ asyncUtilTimeout: 10_000 });
const SIGNED_IN: SessionState = {
  isAuthenticated: true,
  user: { sub: "ada" },
  sessionExpiresIn: null,
  logoutUrl: null,
};
const mounted: RenderResult[] = [];
afterEach(() => {
  for (const result of mounted.splice(0)) {
    result.unmount();
    result.container.remove();
  }
});

const active = { id: "acme", name: "Acme", slug: "acme", roles: ["owner"] };
function workspace(): Workspace {
  return {
    userId: "ada",
    active,
    organizations: {
      data: { organizations: [active] },
      loading: false,
      error: null,
      status: 200,
      reload: () => Promise.resolve(),
    },
  };
}
function mount(
  page: ReactElement,
  callApi: ApiClient["callApi"],
  state = workspace(),
  location = "/",
): RenderResult {
  const client: ApiClient = {
    callApi,
    send: (path, body) =>
      callApi(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
  };
  const result = render(
    <MemoryRouter initialEntries={[location]}>
      <ApiContext.Provider value={client}>
        <WorkspaceContext.Provider value={state}>
          <LiveRegion>{page}</LiveRegion>
        </WorkspaceContext.Provider>
      </ApiContext.Provider>
    </MemoryRouter>,
  );
  for (const dialog of result.container.querySelectorAll("dialog")) {
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => dialog.removeAttribute("open");
  }
  mounted.push(result);
  return result;
}

const cases: {
  name: string;
  page: ReactElement;
  path: string;
  body: unknown;
  empty: string;
  also?: Record<string, unknown>;
}[] = [
  {
    name: "Projects",
    page: <Projects />,
    path: "/api/projects",
    body: { projects: [] },
    empty: "No projects yet",
  },
  {
    name: "Activity",
    page: <Activity />,
    path: "/api/activity",
    body: { activity: [], webhooksConnected: true },
    empty: "No activity yet",
  },
  {
    name: "Members",
    page: <Members />,
    path: "/api/organizations/acme/members",
    body: { members: [] },
    empty: "No members to show",
    also: { "/api/organizations/acme/invitations": { invitations: [] } },
  },
  {
    name: "App access",
    page: <MemberAccessView userId="bob" />,
    path: "/api/organizations/acme/members/bob/roles",
    body: { roles: [] },
    empty: "No roles yet",
    also: {
      "/api/organizations/acme/members": {
        members: [{ userId: "bob", name: "Bob" }],
      },
      "/api/organizations/acme/member-roles": { roles: [] },
    },
  },
  {
    name: "Invitations",
    page: <InvitationOffers offerId={null} continueTo={null} />,
    path: "/api/offers",
    body: { offers: [], unverifiedEmail: null },
    empty: "No invitations waiting",
  },
];

describe("workspace page states", () => {
  for (
    const entry of [
      {
        name: "Projects",
        page: <Projects />,
        role: "link",
        body: {
          projects: [{
            id: "roadmap",
            name: "Roadmap",
            organizationId: "acme",
            archived: false,
          }],
          decidedBy: "permissions claim",
        },
      },
      {
        name: "project details",
        page: <ProjectDetailView projectId="roadmap" />,
        role: "heading",
        body: {
          project: {
            id: "roadmap",
            name: "Roadmap",
            organizationId: "acme",
            archived: false,
          },
          canArchive: true,
        },
      },
    ]
  ) {
    it(`${entry.name} stays product-focused in development`, async () => {
      mount(
        <AppContext.Provider
          value={{ session: SIGNED_IN, isDevelopment: true }}
        >
          <OAuth2Provider
            client={browserClient}
            initialState={{
              isAuthenticated: true,
              user: { sub: "ada", permissions: ["projects:read"] },
            }}
          >
            {entry.page}
          </OAuth2Provider>
        </AppContext.Provider>,
        () => Promise.resolve({ status: 200, body: entry.body }),
      );
      await screen.findByRole(entry.role, { name: "Roadmap" });
      assertFalse(screen.queryByText("How this page was authorized"));
    });
  }

  const invitationLocation =
    "/invitation?organization-invite=offer&return_to=%2Fapp%2Factivity";
  const invitationLogin = `/auth/login?return_to=${
    encodeURIComponent(invitationLocation)
  }`;

  it("preserves the invitation and continuation when the session probe reports signed out", async () => {
    mount(
      <OAuth2Provider
        client={browserClient}
        initialState={{ isAuthenticated: false, user: null }}
      >
        <Invitation
          {...({
            loaderData: {
              offerId: "offer",
              outcome: null,
              continueTo: "/app/activity",
            },
          } as Parameters<typeof Invitation>[0])}
        />
      </OAuth2Provider>,
      () => Promise.resolve({ status: 401, body: null }),
      workspace(),
      invitationLocation,
    );
    assertEquals(
      (await screen.findByRole("link", { name: "Sign in" })).getAttribute(
        "href",
      ),
      invitationLogin,
    );
  });

  it("preserves the invitation and continuation when its offer request returns 401", async () => {
    mount(
      <InvitationOffers offerId="offer" continueTo="/app/activity" />,
      () => Promise.resolve({ status: 401, body: null }),
      workspace(),
      invitationLocation,
    );
    assertEquals(
      (await screen.findByRole("link", { name: "Sign in" })).getAttribute(
        "href",
      ),
      invitationLogin,
    );
  });

  it("explains that activity needs a webhook connection before team updates can appear", async () => {
    mount(
      <AppContext.Provider value={{ session: SIGNED_IN, isDevelopment: true }}>
        <Activity />
      </AppContext.Provider>,
      () =>
        Promise.resolve({
          status: 200,
          body: { activity: [], webhooksConnected: false },
        }),
    );
    await screen.findByRole("heading", {
      name: "Connect webhooks to see activity",
    });
    assertFalse(screen.queryByRole("heading", { name: "No activity yet" }));
  });

  for (const entry of cases) {
    it(`${entry.name} shows loading, handles a failed request, and retries into its empty state`, async () => {
      const first = Promise.withResolvers<ApiAnswer>();
      let calls = 0;
      const result = mount(entry.page, (path) => {
        if (entry.also && path in entry.also) {
          return Promise.resolve({ status: 200, body: entry.also[path] });
        }
        assertEquals(path, entry.path);
        return ++calls === 1
          ? first.promise
          : Promise.resolve({ status: 200, body: entry.body });
      });
      try {
        assert(result.container.querySelector('[aria-busy="true"]'));
        await act(async () => {
          first.resolve({ status: 502, body: { error: "bad_gateway" } });
          await first.promise;
        });
        await userEvent.setup().click(
          await screen.findByRole("button", { name: "Retry" }),
        );
        await screen.findByRole("heading", { name: entry.empty });
        assertEquals(calls, 2);
        assertFalse(result.container.querySelector('[aria-busy="true"]'));
      } finally {
        first.resolve({ status: 502, body: null });
      }
    });
  }

  it("project detail retries a failure and explains an unavailable project", async () => {
    let calls = 0;
    mount(
      <ProjectDetailView projectId="missing" />,
      () => Promise.resolve({ status: ++calls === 1 ? 502 : 404, body: null }),
    );
    await userEvent.setup().click(
      await screen.findByRole("button", { name: "Retry" }),
    );
    await screen.findByRole("heading", { name: "Project not found" });
    assertEquals(calls, 2);
    assertEquals(
      screen.getByRole("link", { name: "Back to projects" }).getAttribute(
        "href",
      ),
      "/app/projects",
    );
  });

  it("organization settings retries its shared membership failure and offers the first organization", async () => {
    const state = workspace();
    state.active = null;
    let retries = 0;
    state.organizations = {
      data: null,
      loading: false,
      error: "Could not load your organizations.",
      status: 502,
      reload: () => {
        retries++;
        return Promise.resolve();
      },
    };
    const result = mount(
      <OrganizationSettings />,
      () => Promise.reject(new Error("Unexpected request")),
      state,
    );
    await userEvent.setup().click(
      screen.getByRole("button", { name: "Retry" }),
    );
    assertEquals(retries, 1);
    result.unmount();
    const empty = workspace();
    empty.active = null;
    empty.organizations.data = { organizations: [] };
    mount(
      <OrganizationSettings />,
      () => Promise.reject(new Error("Unexpected request")),
      empty,
    );
    assert(screen.getByRole("link", { name: "Create organization" }));
  });
});

describe("workspace writes", () => {
  it("archives once on repeated activation and moves focus to the heading after the control disappears", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    let writes = 0;
    let archived = false;
    mount(<ProjectDetailView projectId="roadmap" />, (_path, init) => {
      if (init?.method === "POST") {
        writes++;
        return sent.promise;
      }
      return Promise.resolve({
        status: 200,
        body: {
          project: {
            id: "roadmap",
            name: "Roadmap",
            organizationId: "acme",
            archived,
          },
          canArchive: true,
        },
      });
    });
    try {
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Archive project" }),
      );
      const dialog = screen.getByRole("dialog", { name: "Archive Roadmap?" });
      const confirm = within(dialog).getByRole("button", {
        name: "Archive project",
      });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      assertEquals(writes, 1);
      await act(async () => {
        archived = true;
        sent.resolve({ status: 200, body: {} });
        await sent.promise;
      });
      await screen.findAllByText("Archived Roadmap.");
      await waitFor(() =>
        assert(
          document.activeElement ===
            screen.getByRole("heading", { name: "Roadmap", level: 1 }),
        )
      );
      assertFalse(screen.queryByRole("button", { name: "Archive project" }));
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("refuses an organization name with hidden characters before sending it", async () => {
    let writes = 0;
    mount(<NewOrganization />, () => {
      writes++;
      return Promise.resolve({ status: 201, body: null });
    });
    const user = userEvent.setup();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Acme\u202e" },
    });
    await user.type(screen.getByRole("textbox", { name: "Handle" }), "acme");
    await user.click(
      screen.getByRole("button", { name: "Create organization" }),
    );
    assert(
      screen.getByText(
        "Remove line breaks and hidden characters from the name.",
      ),
    );
    assertEquals(writes, 0);
  });

  it("validates organization fields, preserves input on failure, and sends only one create request", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    let writes = 0;
    const result = mount(<NewOrganization />, (_path, init) => {
      assertEquals(init?.method, "POST");
      writes++;
      return sent.promise;
    });
    try {
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("button", { name: "Create organization" }),
      );
      assert(
        document.activeElement ===
          screen.getByRole("textbox", { name: "Name" }),
      );
      assertEquals(writes, 0);
      await user.type(screen.getByRole("textbox", { name: "Name" }), "My team");
      await user.type(
        screen.getByRole("textbox", { name: "Handle" }),
        "my-team",
      );
      const form = result.container.querySelector("form");
      assert(form);
      fireEvent.submit(form);
      fireEvent.submit(form);
      assertEquals(writes, 1);
      await act(async () => {
        sent.resolve({ status: 502, body: null });
        await sent.promise;
      });
      await screen.findAllByText(
        "Could not create the organization. Check the details and try again.",
      );
      assertEquals(
        (screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement)
          .value,
        "My team",
      );
      assertEquals(
        (screen.getByRole("textbox", { name: "Handle" }) as HTMLInputElement)
          .value,
        "my-team",
      );
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("submits one invitation and keeps the entered address when sending fails", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    let writes = 0;
    const result = mount(<Members />, (path, init) => {
      if (init?.method === "POST") {
        writes++;
        return sent.promise;
      }
      return Promise.resolve({
        status: 200,
        body: path.endsWith("/invitations")
          ? { invitations: [] }
          : { members: [] },
      });
    });
    try {
      const user = userEvent.setup();
      await screen.findByRole("heading", { name: "No members to show" });
      await user.click(
        within(screen.getByRole("region", { name: "Team members" })).getByRole(
          "button",
          { name: "Invite teammate" },
        ),
      );
      await user.type(
        screen.getByRole("textbox", { name: "Email" }),
        "teammate@example.com",
      );
      const form = result.container.querySelector("form");
      assert(form);
      fireEvent.submit(form);
      fireEvent.submit(form);
      assertEquals(writes, 1);
      await act(async () => {
        sent.resolve({ status: 502, body: null });
        await sent.promise;
      });
      await screen.findAllByText(
        "Could not send the invitation. Please try again.",
      );
      assertEquals(
        (screen.getByRole("textbox", { name: "Email" }) as HTMLInputElement)
          .value,
        "teammate@example.com",
      );
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  const bob = {
    id: "grant-bob",
    userId: "bob",
    role: "member",
    name: "Bob",
    email: "bob@example.com",
    acceptedAt: "2026-09-01T00:00:00.000Z",
  };
  const pendingInvitation = {
    id: "invitation-1",
    email: "pat@example.com",
    role: "member",
    expiresAt: "2999-01-01T00:00:00.000Z",
    acceptedAt: null,
  };

  function rosterClient(
    onDelete: (path: string) => Promise<ApiAnswer>,
    state: { members: typeof bob[]; invitations: typeof pendingInvitation[] },
  ): ApiClient["callApi"] {
    return (path, init) => {
      if (init?.method === "DELETE") return onDelete(path);
      return Promise.resolve({
        status: 200,
        body: path.endsWith("/invitations")
          ? { invitations: state.invitations }
          : { members: state.members },
      });
    };
  }

  it("removes a member once, then moves focus to the heading after the row disappears", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    const deleted: string[] = [];
    const state = { members: [bob], invitations: [] };
    mount(
      <Members />,
      rosterClient((path) => {
        deleted.push(path);
        return sent.promise;
      }, state),
    );
    try {
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Remove Bob" }),
      );
      const dialog = screen.getByRole("dialog", { name: "Remove Bob?" });
      const confirm = within(dialog).getByRole("button", {
        name: "Remove member",
      });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      assertEquals(deleted, ["/api/organizations/acme/members/bob"]);
      await act(async () => {
        state.members = [];
        sent.resolve({ status: 204, body: null });
        await sent.promise;
      });
      await screen.findAllByText("Removed Bob from Acme.");
      await waitFor(() =>
        assert(
          document.activeElement ===
            screen.getByRole("heading", { name: "Members", level: 1 }),
        )
      );
      assertFalse(screen.queryByRole("button", { name: "Remove Bob" }));
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("names the roster table apart from the region around it, so no two landmarks share a name", async () => {
    mount(
      <Members />,
      rosterClient(() => Promise.reject(new Error("no delete")), {
        members: [bob],
        invitations: [pendingInvitation],
      }),
    );
    await screen.findByRole("table", { name: "Members and invitations" });
    const names = screen.getAllByRole("region").map((region) =>
      region.getAttribute("aria-label")
    );
    assertEquals(
      names.filter((name, index) => names.indexOf(name) !== index),
      [],
      `regions named ${
        JSON.stringify(names)
      } must each have a name of their own`,
    );
  });

  it("removes a person with one control however many roles they hold", async () => {
    const deleted: string[] = [];
    const state = {
      members: [bob, { ...bob, id: "grant-bob-admin", role: "admin" }],
      invitations: [],
    };
    mount(
      <Members />,
      rosterClient((path) => {
        deleted.push(path);
        state.members = [];
        return Promise.resolve({ status: 204, body: null });
      }, state),
    );
    const user = userEvent.setup();
    const remove = await screen.findAllByRole("button", { name: "Remove Bob" });
    assertEquals(remove.length, 1, "one row and one control per person");
    assertEquals(screen.getAllByText("Bob").length, 1);
    assert(screen.getByText("Admin, Member"));
    await user.click(remove[0]);
    await user.click(
      within(screen.getByRole("dialog", { name: "Remove Bob?" })).getByRole(
        "button",
        { name: "Remove member" },
      ),
    );
    await screen.findAllByText("Removed Bob from Acme.");
    assertEquals(
      deleted,
      ["/api/organizations/acme/members/bob"],
      "the person is removed through the per-person route, which revokes every row",
    );
  });

  it("keeps a refused removal visible in product words, never the tenant's own sentence", async () => {
    const state = { members: [bob], invitations: [] };
    mount(
      <Members />,
      rosterClient(
        () =>
          Promise.resolve({
            status: 409,
            body: {
              error: "refused_by_tenant",
              detail:
                "This is the organization's last owner — make someone else an owner before revoking this membership.",
            },
          }),
        state,
      ),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Bob" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Remove Bob?" })).getByRole(
        "button",
        { name: "Remove member" },
      ),
    );
    await screen.findAllByText(
      "Bob is the only owner of Acme. Make someone else an owner first.",
    );
    assertFalse(screen.queryByText(/revoking this membership/));
    assert(screen.getByRole("button", { name: "Remove Bob" }));
  });

  it("renders a product sentence for the relay's own 502, not its endpoint and status", async () => {
    const state = { members: [bob], invitations: [] };
    mount(
      <Members />,
      rosterClient(
        () =>
          Promise.resolve({
            status: 502,
            body: {
              error: "bad_gateway",
              detail: "DELETE /api/organizations/acme/members/bob answered 503",
            },
          }),
        state,
      ),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove Bob" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Remove Bob?" })).getByRole(
        "button",
        { name: "Remove member" },
      ),
    );
    await screen.findAllByText("Could not remove Bob. Please try again.");
    assertFalse(screen.queryByText(/answered 503/));
    assertFalse(screen.queryByText(/\/api\/organizations/));
  });

  const ada = {
    id: "grant-ada",
    userId: "ada",
    role: "admin",
    name: "Ada",
    email: "ada@example.com",
    acceptedAt: "2026-09-01T00:00:00.000Z",
  };

  it("words a self-removal refusal by its code, and any other 400 as a plain failure", async () => {
    for (
      const [body, sentence] of [
        [
          { error: "invalid_request", code: "self_removal", detail: "x" },
          "You cannot remove yourself. Ask another owner or administrator.",
        ],
        [
          {
            error: "invalid_request",
            detail: "Name the role to grant by its id.",
          },
          "Could not remove Bob. Please try again.",
        ],
      ] as const
    ) {
      const result = mount(
        <Members />,
        rosterClient(
          () => Promise.resolve({ status: 400, body }),
          { members: [bob], invitations: [] },
        ),
      );
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Remove Bob" }),
      );
      await user.click(
        within(screen.getByRole("dialog", { name: "Remove Bob?" })).getByRole(
          "button",
          { name: "Remove member" },
        ),
      );
      await screen.findAllByText(sentence);
      assertFalse(screen.queryByText(/Name the role/));
      result.unmount();
      result.container.remove();
    }
  });

  it("derives the own row from the session through the real shell, not from a prop", async () => {
    const client: ApiClient = {
      callApi: (path) =>
        Promise.resolve({
          status: 200,
          body: path === "/api/organizations"
            ? { organizations: [active] }
            : path.endsWith("/invitations")
            ? { invitations: [] }
            : { members: [ada, bob] },
        }),
      send: () => Promise.resolve({ status: 502, body: null }),
    };
    const result = render(
      <AppContext.Provider value={{ session: SIGNED_IN, isDevelopment: false }}>
        <OAuth2Provider
          client={browserClient}
          initialState={{
            isAuthenticated: true,
            user: {
              sub: "ada",
              permissions: ["projects:read"],
              organizationId: "acme",
            },
          }}
        >
          <ApiContext.Provider value={client}>
            <LiveRegion>
              <MemoryRouter initialEntries={["/app/settings/members"]}>
                <Routes>
                  <Route element={<AppShell />}>
                    <Route path="/app/settings/members" element={<Members />} />
                  </Route>
                </Routes>
              </MemoryRouter>
            </LiveRegion>
          </ApiContext.Provider>
        </OAuth2Provider>
      </AppContext.Provider>,
    );
    mounted.push(result);
    await screen.findByRole("button", { name: "Remove Bob" });
    assertFalse(
      screen.queryByRole("button", { name: "Remove Ada" }),
      "the shell hands the page the session's own id, so the signed-in person's row carries no Remove",
    );
  });

  it("hides Remove on the signed-in person's own row, whatever they hold", async () => {
    mount(
      <Members />,
      rosterClient(() => Promise.resolve({ status: 502, body: null }), {
        members: [ada, { ...ada, id: "grant-ada-member", role: "member" }, bob],
        invitations: [],
      }),
    );
    await screen.findByRole("button", { name: "Remove Bob" });
    assertFalse(screen.queryByRole("button", { name: "Remove Ada" }));
    assert(screen.getByText("Admin, Member"));
  });

  it("reloads the roster after a refused removal, so what was actually revoked shows", async () => {
    const state = {
      members: [bob, { ...bob, id: "grant-bob-admin", role: "admin" }],
      invitations: [],
    };
    mount(
      <Members />,
      rosterClient(() => {
        state.members = [bob];
        return Promise.resolve({
          status: 403,
          body: {
            error: "refused_by_tenant",
            detail:
              "Only an owner of this organization can offer or revoke its owner role.",
          },
        });
      }, state),
    );
    const user = userEvent.setup();
    await screen.findByText("Admin, Member");
    await user.click(screen.getByRole("button", { name: "Remove Bob" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Remove Bob?" })).getByRole(
        "button",
        { name: "Remove member" },
      ),
    );
    await screen.findAllByText(
      "Only an owner can remove Bob, who is an owner here.",
    );
    await waitFor(() => assertFalse(screen.queryByText("Admin, Member")));
    const row = screen.getByText("Bob").closest("tr")?.textContent ?? "";
    assertStringIncludes(row, "Member");
    assertFalse(row.includes("Admin"));
    assert(screen.getByRole("button", { name: "Remove Bob" }));
  });

  it("words a refused withdrawal without the relay's endpoint or status", async () => {
    mount(
      <Members />,
      rosterClient(
        () =>
          Promise.resolve({
            status: 502,
            body: {
              error: "bad_gateway",
              detail:
                "DELETE /api/organizations/acme/invitations/invitation-1 answered 503",
            },
          }),
        { members: [bob], invitations: [pendingInvitation] },
      ),
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", {
        name: "Withdraw the invitation to pat@example.com",
      }),
    );
    await user.click(
      within(
        screen.getByRole("dialog", {
          name: "Withdraw the invitation to pat@example.com?",
        }),
      ).getByRole("button", { name: "Withdraw invitation" }),
    );
    await screen.findAllByText(
      "Could not withdraw the invitation to pat@example.com. Please try again.",
    );
    assertFalse(screen.queryByText(/answered 503/));
    assertFalse(screen.queryByText(/\/api\/organizations/));
  });

  it("tells the inviter when the address already holds the role", async () => {
    const result = mount(<Members />, (path, init) => {
      if (init?.method === "POST") {
        return Promise.resolve({
          status: 409,
          body: {
            error: "refused_by_tenant",
            detail:
              "That address already holds the role or an unwithdrawn invitation to it; constraint organization_memberships_unique",
          },
        });
      }
      return Promise.resolve({
        status: 200,
        body: path.endsWith("/invitations")
          ? { invitations: [] }
          : { members: [] },
      });
    });
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "No members to show" });
    await user.click(
      within(screen.getByRole("region", { name: "Team members" })).getByRole(
        "button",
        { name: "Invite teammate" },
      ),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Email" }),
      "teammate@example.com",
    );
    const form = result.container.querySelector("form");
    assert(form);
    fireEvent.submit(form);
    await screen.findAllByText(
      "teammate@example.com already holds that role in Acme, or already has an invitation to it.",
    );
    assertFalse(screen.queryByText(/organization_memberships_unique/));
  });

  it("shows a plain member the roster only, with no manager controls and no invitations request", async () => {
    const requested: string[] = [];
    const state = workspace();
    state.active = { ...active, roles: ["member"] };
    mount(
      <Members />,
      (path) => {
        requested.push(path);
        return Promise.resolve({
          status: 200,
          body: {
            members: [bob, {
              ...bob,
              id: "grant-olivia",
              userId: "olivia",
              name: "Olivia",
              role: "owner",
            }],
          },
        });
      },
      state,
    );
    await screen.findByText("Olivia");
    assertFalse(screen.queryByRole("button", { name: "Invite teammate" }));
    assertFalse(screen.queryByRole("button", { name: /^Remove / }));
    assertFalse(screen.queryByRole("columnheader", { name: "Actions" }));
    assertEquals(requested, ["/api/organizations/acme/members"]);
  });

  it("offers an admin every manager control except removing an owner", async () => {
    const state = workspace();
    state.active = { ...active, roles: ["admin"] };
    mount(
      <Members />,
      rosterClient(() => Promise.resolve({ status: 502, body: null }), {
        members: [bob, {
          ...bob,
          id: "grant-olivia",
          userId: "olivia",
          name: "Olivia",
          role: "owner",
        }, {
          ...bob,
          id: "grant-olivia-member",
          userId: "olivia",
          name: "Olivia",
          role: "member",
        }],
        invitations: [pendingInvitation],
      }),
      state,
    );
    await screen.findByText("Olivia");
    assert(screen.getByRole("button", { name: "Invite teammate" }));
    assert(screen.getByRole("button", { name: "Remove Bob" }));
    assertFalse(screen.queryByRole("button", { name: "Remove Olivia" }));
    assert(
      screen.getByRole("button", {
        name: "Withdraw the invitation to pat@example.com",
      }),
    );
  });

  it("withdraws an invitation once and drops it from the roster", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    const deleted: string[] = [];
    const state = { members: [bob], invitations: [pendingInvitation] };
    mount(
      <Members />,
      rosterClient((path) => {
        deleted.push(path);
        return sent.promise;
      }, state),
    );
    try {
      const user = userEvent.setup();
      await screen.findByText("Invited");
      await user.click(
        screen.getByRole("button", {
          name: "Withdraw the invitation to pat@example.com",
        }),
      );
      const confirm = within(
        screen.getByRole("dialog", {
          name: "Withdraw the invitation to pat@example.com?",
        }),
      ).getByRole("button", { name: "Withdraw invitation" });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      assertEquals(deleted, [
        "/api/organizations/acme/invitations/invitation-1",
      ]);
      await act(async () => {
        state.invitations = [];
        sent.resolve({ status: 204, body: null });
        await sent.promise;
      });
      await screen.findAllByText("Withdrew the invitation to pat@example.com.");
      await waitFor(() => assertFalse(screen.queryByText("pat@example.com")));
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("words a failed rename without the relay's endpoint or status", async () => {
    const result = mount(<OrganizationSettings />, () =>
      Promise.resolve({
        status: 502,
        body: {
          error: "bad_gateway",
          detail: "PATCH /api/organizations/acme answered 503",
        },
      }));
    const user = userEvent.setup();
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Acme Corp");
    const form = result.container.querySelector("form");
    assert(form);
    fireEvent.submit(form);
    await screen.findAllByText("Could not save the changes. Please try again.");
    assertFalse(screen.queryByText(/answered 503/));
    assertFalse(screen.queryByText(/\/api\/organizations/));
  });

  it("saves an organization rename once and keeps the fields when the handle is taken", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    const patched: string[] = [];
    const result = mount(<OrganizationSettings />, (_path, init) => {
      assertEquals(init?.method, "PATCH");
      patched.push(String(init?.body));
      return sent.promise;
    });
    try {
      const user = userEvent.setup();
      const handle = screen.getByRole("textbox", { name: "Handle" });
      await user.clear(handle);
      await user.type(handle, "acme-2");
      const form = result.container.querySelector("form");
      assert(form);
      fireEvent.submit(form);
      fireEvent.submit(form);
      assertEquals(patched, ['{"slug":"acme-2"}']);
      await act(async () => {
        sent.resolve({ status: 409, body: { error: "refused_by_tenant" } });
        await sent.promise;
      });
      await screen.findByText("This handle is already in use. Choose another.");
      assertEquals((handle as HTMLInputElement).value, "acme-2");
      assert(document.activeElement === handle);
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("deletes the organization only after confirmation, and words a refusal without the tenant's ids", async () => {
    let deletes = 0;
    mount(<OrganizationSettings />, (_path, init) => {
      assertEquals(init?.method, "DELETE");
      deletes++;
      return Promise.resolve({
        status: 409,
        body: {
          error: "refused_by_tenant",
          detail:
            "This organization still holds a role on tenant 0f3c2a1e-6b7d-4c8e-9f01-23456789abcd; revoke or transfer it first.",
        },
      });
    });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Delete organization" }),
    );
    assertEquals(deletes, 0);
    await user.click(
      within(screen.getByRole("dialog", { name: "Delete Acme?" })).getByRole(
        "button",
        { name: "Delete organization" },
      ),
    );
    await screen.findAllByText(
      "This organization still holds access elsewhere, so it cannot be deleted yet. Remove that access first.",
    );
    assertFalse(screen.queryByText(/0f3c2a1e/));
    assertFalse(screen.queryByText(/tenant/));
    assertEquals(deletes, 1);
  });

  it("shows organization settings read-only to a plain member and without the danger zone to an admin", () => {
    const asMember = workspace();
    asMember.active = { ...active, roles: ["member"] };
    const result = mount(
      <OrganizationSettings />,
      () => Promise.reject(new Error("Unexpected request")),
      asMember,
    );
    assertFalse(screen.queryByRole("textbox", { name: "Name" }));
    assertFalse(screen.queryByRole("button", { name: "Delete organization" }));
    assert(screen.getByText("acme"));
    result.unmount();
    const asAdmin = workspace();
    asAdmin.active = { ...active, roles: ["admin"] };
    mount(
      <OrganizationSettings />,
      () => Promise.reject(new Error("Unexpected request")),
      asAdmin,
    );
    assert(screen.getByRole("textbox", { name: "Name" }));
    assertFalse(screen.queryByRole("button", { name: "Delete organization" }));
  });

  it("accepts one invitation and focuses its outcome after removing the action", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    let writes = 0;
    mount(
      <InvitationOffers offerId={null} continueTo={null} />,
      (_path, init) => {
        if (init?.method === "POST") {
          writes++;
          return sent.promise;
        }
        return Promise.resolve({
          status: 200,
          body: {
            offers: [{
              id: "offer",
              organizationName: "Acme",
              roleName: "Member",
            }],
            unverifiedEmail: null,
          },
        });
      },
    );
    try {
      const accept = await screen.findByRole("button", {
        name: "Accept invitation",
      });
      fireEvent.click(accept);
      fireEvent.click(accept);
      assertEquals(writes, 1);
      await act(async () => {
        sent.resolve({
          status: 200,
          body: { status: "accepted", membership: { organizationId: "acme" } },
        });
        await sent.promise;
      });
      await waitFor(() =>
        assertStringIncludes(
          document.activeElement?.textContent ?? "",
          "You're a member now.",
        )
      );
      assertFalse(screen.queryByRole("button", { name: "Accept invitation" }));
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });
});

describe("project creation", () => {
  const roadmap = {
    id: "roadmap",
    name: "Roadmap",
    organizationId: "acme",
    archived: false,
  };

  it("offers New project from an empty list to a person who may create one", async () => {
    mount(
      <Projects />,
      () =>
        Promise.resolve({
          status: 200,
          body: { projects: [], canCreate: true },
        }),
    );
    const empty = (await screen.findByRole("heading", {
      name: "No projects yet",
    })).parentElement;
    assert(empty);
    assertEquals(
      within(empty).getByRole("link", { name: "New project" }).getAttribute(
        "href",
      ),
      "/app/projects/new",
    );
    assertEquals(
      screen.getAllByRole("link", { name: "New project" }).length,
      1,
    );
    assertFalse(screen.queryByRole("link", { name: "View your team" }));
  });

  it("explains an empty list to a person who may not create projects, and offers no New project", async () => {
    mount(
      <Projects />,
      () =>
        Promise.resolve({
          status: 200,
          body: { projects: [], canCreate: false },
        }),
    );
    await screen.findByRole("heading", { name: "No projects yet" });
    assert(
      screen.getByText(
        "Projects your team creates will appear here. Ask an owner or administrator if you need to start one.",
      ),
    );
    assertFalse(screen.queryByRole("link", { name: "New project" }));
    assertFalse(screen.queryByRole("button", { name: /details|why/i }));
    assertFalse(document.querySelector("details"));
  });

  it("offers New project above a list only to a person who may create one", async () => {
    const allowed = mount(
      <Projects />,
      () =>
        Promise.resolve({
          status: 200,
          body: { projects: [roadmap], canCreate: true },
        }),
    );
    await screen.findByRole("link", { name: "Roadmap" });
    assertEquals(
      screen.getByRole("link", { name: "New project" }).getAttribute("href"),
      "/app/projects/new",
    );
    allowed.unmount();
    mount(
      <Projects />,
      () =>
        Promise.resolve({
          status: 200,
          body: { projects: [roadmap], canCreate: false },
        }),
    );
    await screen.findByRole("link", { name: "Roadmap" });
    assertFalse(screen.queryByRole("link", { name: "New project" }));
  });

  function mountNewProject(
    write: ApiClient["callApi"],
    canCreate = true,
  ): RenderResult {
    return mount(
      <Routes>
        <Route path="/app/projects/new" element={<NewProject />} />
        <Route path="/app/projects/:projectId" element={<p>Opened</p>} />
      </Routes>,
      (path, init) =>
        init?.method === "POST" ? write(path, init) : Promise.resolve({
          status: 200,
          body: { projects: [], canCreate },
        }),
      workspace(),
      "/app/projects/new",
    );
  }

  it("explains to a person who may not create projects instead of showing the form", async () => {
    let writes = 0;
    mountNewProject(() => {
      writes++;
      return Promise.resolve({ status: 201, body: null });
    }, false);
    await screen.findByRole("heading", {
      name: "You can't create projects here",
    });
    assert(
      screen.getByText(
        "Ask an owner or administrator of Acme if you need to start a project.",
      ),
    );
    assertFalse(screen.queryByRole("textbox", { name: "Name" }));
    assertFalse(screen.queryByRole("button", { name: "Create project" }));
    assertFalse(document.querySelector("details"));
    assertEquals(writes, 0);
  });

  it("refuses a name with hidden characters or nothing visible before sending it", async () => {
    let writes = 0;
    mountNewProject(() => {
      writes++;
      return Promise.resolve({ status: 201, body: null });
    });
    const user = userEvent.setup();
    const input = await screen.findByRole("textbox", { name: "Name" });
    for (
      const [typed, copy] of [
        ["\u200b", "Remove line breaks and hidden characters from the name."],
        [
          "Launch\u202e",
          "Remove line breaks and hidden characters from the name.",
        ],
        ["\u3164", "Enter a project name."],
      ]
    ) {
      fireEvent.change(input, { target: { value: typed } });
      await user.click(screen.getByRole("button", { name: "Create project" }));
      assert(screen.getByText(copy), typed);
      assert(document.activeElement === input);
    }
    assertEquals(writes, 0);
  });

  it("shows the API's name refusal on the field", async () => {
    mountNewProject(() =>
      Promise.resolve({
        status: 400,
        body: { code: "invalid_project_name", reason: "too_long" },
      })
    );
    const user = userEvent.setup();
    await user.type(
      await screen.findByRole("textbox", { name: "Name" }),
      "Launch",
    );
    await user.click(screen.getByRole("button", { name: "Create project" }));
    await screen.findByText("Use a name of 100 characters or fewer.");
    assert(
      document.activeElement ===
        screen.getByRole("textbox", { name: "Name" }),
    );
  });

  it("requires a name, sends one create request with only the name, and opens the new project", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    const writes: { path: string; body: unknown }[] = [];
    const result = mountNewProject((path, init) => {
      writes.push({ path, body: JSON.parse(String(init?.body)) });
      return sent.promise;
    });
    try {
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Create project" }),
      );
      assert(
        document.activeElement ===
          screen.getByRole("textbox", { name: "Name" }),
      );
      assert(screen.getByText("Enter a project name."));
      assertEquals(writes.length, 0);
      await user.type(
        screen.getByRole("textbox", { name: "Name" }),
        "  Launch  ",
      );
      const form = result.container.querySelector("form");
      assert(form);
      fireEvent.submit(form);
      fireEvent.submit(form);
      assertEquals(writes, [{
        path: "/api/projects",
        body: { name: "Launch" },
      }]);
      await act(async () => {
        sent.resolve({
          status: 201,
          body: { project: { ...roadmap, id: "launch", name: "Launch" } },
        });
        await sent.promise;
      });
      await screen.findByText("Opened");
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("keeps the name and says so when the organization refuses the new project", async () => {
    mountNewProject(() =>
      Promise.resolve({
        status: 403,
        body: { code: "project_create_forbidden" },
      })
    );
    const user = userEvent.setup();
    await user.type(
      await screen.findByRole("textbox", { name: "Name" }),
      "Launch",
    );
    await user.click(screen.getByRole("button", { name: "Create project" }));
    await screen.findAllByText(
      "You cannot create projects in this organization. Ask an owner or administrator.",
    );
    assertEquals(
      (screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement)
        .value,
      "Launch",
    );
    assertFalse(screen.queryByText("Opened"));
  });
});

describe("app access", () => {
  const MEMBER = "/api/organizations/acme/members/bob";
  const lead: HeldRole = { id: "role-lead", builtInRole: null, name: "Lead" };
  const vocabulary: RoleOption[] = [
    { slug: "owner", name: "Owner" },
    { slug: "admin", name: "Admin" },
    { slug: "member", name: "Member" },
    { id: "role-lead", slug: "lead", name: "Lead" },
    { id: "role-reviewer", slug: "reviewer", name: "Reviewer" },
  ];

  function accessClient(
    state: { held: HeldRole[]; options?: RoleOption[] },
    onWrite: (path: string, init: RequestInit) => Promise<ApiAnswer>,
    requested: string[] = [],
  ): ApiClient["callApi"] {
    return (path, init) => {
      if (init?.method) return onWrite(path, init);
      requested.push(path);
      return Promise.resolve(accessAnswer(path, state));
    };
  }

  function accessAnswer(
    path: string,
    state: { held: HeldRole[]; options?: RoleOption[] },
  ): ApiAnswer {
    if (path === "/api/organizations/acme/members") {
      return {
        status: 200,
        body: { members: [{ userId: "bob", name: "Bob", role: "member" }] },
      };
    }
    if (path === "/api/organizations/acme/member-roles") {
      return { status: 200, body: { roles: state.options ?? vocabulary } };
    }
    assertEquals(path, `${MEMBER}/roles`);
    return { status: 200, body: { roles: state.held } };
  }

  function liveRegionText(): string {
    return screen.getByRole("status").textContent ?? "";
  }

  it("grants a role once on repeated activation, announces it, lists it, and moves focus to the list heading", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    const writes: { path: string; method?: string; body: unknown }[] = [];
    const state = { held: [lead] };
    mount(
      <MemberAccessView userId="bob" />,
      accessClient(state, (path, init) => {
        writes.push({
          path,
          method: init.method,
          body: JSON.parse(String(init.body)),
        });
        return sent.promise;
      }),
    );
    try {
      const select = await screen.findByRole("combobox", { name: "Role" });
      assertEquals(
        [...(select as HTMLSelectElement).options].map((option) =>
          option.textContent
        ),
        ["Reviewer"],
        "only an application role the member does not already hold is offered; a built-in tier is never one",
      );
      const grant = screen.getByRole("button", { name: "Grant role" });
      fireEvent.click(grant);
      fireEvent.click(grant);
      assertEquals(writes, [{
        path: `${MEMBER}/roles`,
        method: "POST",
        body: { roleId: "role-reviewer" },
      }]);
      await act(async () => {
        state.held = [lead, {
          id: "role-reviewer",
          builtInRole: null,
          name: "Reviewer",
        }];
        sent.resolve({ status: 201, body: { assignment: {} } });
        await sent.promise;
      });
      await screen.findByRole("cell", { name: "Reviewer" });
      assertStringIncludes(liveRegionText(), "Granted Reviewer to Bob.");
      await waitFor(() =>
        assert(
          document.activeElement ===
            screen.getByRole("heading", { name: "Roles", level: 2 }),
        )
      );
      assertStringIncludes(
        screen.getByRole("form", { name: "Grant a role" }).textContent ?? "",
        "Bob already holds every role you can grant.",
      );
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("revokes a role only after confirmation, once, and moves focus to the list heading after the row disappears", async () => {
    const sent = Promise.withResolvers<ApiAnswer>();
    const deleted: string[] = [];
    const state = { held: [lead] };
    mount(
      <MemberAccessView userId="bob" />,
      accessClient(state, (path, init) => {
        assertEquals(init.method, "DELETE");
        deleted.push(path);
        return sent.promise;
      }),
    );
    try {
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Revoke Lead from Bob" }),
      );
      assertEquals(deleted, [], "nothing is revoked before confirmation");
      const confirm = within(
        screen.getByRole("dialog", { name: "Revoke Lead from Bob?" }),
      ).getByRole("button", { name: "Revoke role" });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      assertEquals(deleted, [`${MEMBER}/roles/role-lead`]);
      await act(async () => {
        state.held = [];
        sent.resolve({ status: 204, body: null });
        await sent.promise;
      });
      await screen.findByRole("heading", { name: "No roles yet" });
      assertStringIncludes(liveRegionText(), "Revoked Lead from Bob.");
      await waitFor(() =>
        assert(
          document.activeElement ===
            screen.getByRole("heading", { name: "Roles", level: 2 }),
        )
      );
      assertFalse(
        screen.queryByRole("button", { name: "Revoke Lead from Bob" }),
      );
    } finally {
      sent.resolve({ status: 502, body: null });
    }
  });

  it("revokes a built-in role a member holds by its slug, since it has no id", async () => {
    const deleted: string[] = [];
    mount(
      <MemberAccessView userId="bob" />,
      accessClient(
        { held: [{ id: null, builtInRole: "admin", name: "Admin" }] },
        (path) => {
          deleted.push(path);
          return Promise.resolve({ status: 204, body: null });
        },
      ),
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Revoke Admin from Bob" }),
    );
    await user.click(
      within(screen.getByRole("dialog", { name: "Revoke Admin from Bob?" }))
        .getByRole("button", { name: "Revoke role" }),
    );
    assertEquals(deleted, [`${MEMBER}/roles/admin`]);
  });

  it("words a refused grant or revoke in product words, never the relay's own sentence", async () => {
    let answer: ApiAnswer = {
      status: 404,
      body: {
        error: "refused_by_tenant",
        detail: "organization role not found",
      },
    };
    mount(
      <MemberAccessView userId="bob" />,
      accessClient({ held: [lead] }, () => Promise.resolve(answer)),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Grant role" }));
    await screen.findAllByText(
      "Bob is no longer a member here, or Reviewer is no longer available.",
    );
    answer = {
      status: 502,
      body: {
        error: "bad_gateway",
        detail: "POST /api/organizations/acme/members/bob/roles answered 503",
      },
    };
    await user.click(await screen.findByRole("button", { name: "Grant role" }));
    await screen.findAllByText("Could not grant Reviewer. Please try again.");
    answer = { status: 403, body: { error: "refused_by_tenant" } };
    await user.click(
      await screen.findByRole("button", { name: "Revoke Lead from Bob" }),
    );
    await user.click(
      within(screen.getByRole("dialog", { name: "Revoke Lead from Bob?" }))
        .getByRole("button", { name: "Revoke role" }),
    );
    await screen.findAllByText("You cannot revoke Lead. Ask an owner.");
    assertFalse(screen.queryByText(/not found|answered|\/api\//));
  });

  it("shows a plain member that they cannot manage app access, and asks for nothing", () => {
    const requested: string[] = [];
    const state = workspace();
    state.active = { ...active, roles: ["member"] };
    mount(
      <MemberAccessView userId="bob" />,
      accessClient({ held: [] }, () => {
        throw new Error("a plain member has no control to write with");
      }, requested),
      state,
    );
    assert(
      screen.getByRole("heading", {
        name: "You cannot manage app access in Acme",
      }),
    );
    assertEquals(
      screen.getByRole("link", { name: "Back to members" }).getAttribute(
        "href",
      ),
      "/app/settings/members",
    );
    assertFalse(screen.queryByRole("button", { name: "Grant role" }));
    assertEquals(requested, []);
  });

  it("explains a person who is no longer a member instead of offering roles", async () => {
    mount(
      <MemberAccessView userId="bob" />,
      (path) =>
        Promise.resolve(
          path.endsWith("/members/bob/roles")
            ? { status: 404, body: { error: "refused_by_tenant" } }
            : { status: 200, body: { members: [], roles: vocabulary } },
        ),
    );
    await screen.findByRole("heading", { name: "Member not found" });
    assertFalse(screen.queryByRole("button", { name: "Grant role" }));
    assertFalse(screen.queryByRole("button", { name: "Retry" }));
  });

  it("says when no role is available to grant at all", async () => {
    mount(
      <MemberAccessView userId="bob" />,
      accessClient(
        { held: [], options: vocabulary.filter((role) => !role.id) },
        () => Promise.reject(new Error("no write")),
      ),
    );
    await screen.findAllByText("No roles are available to grant yet.");
    assertFalse(screen.queryByRole("button", { name: "Grant role" }));
  });

  function h1Focused(title: string): void {
    assert(
      document.activeElement ===
        screen.getByRole("heading", { name: title, level: 1 }),
      `focus is on the ${title} heading`,
    );
  }

  it("moves focus to the page heading once the screen first settles, then to the Roles heading after an outcome", async () => {
    const state = { held: [lead] };
    mount(
      <MemberAccessView userId="bob" />,
      accessClient(state, () => {
        state.held = [];
        return Promise.resolve({ status: 204, body: null });
      }),
    );
    await screen.findByRole("button", { name: "Grant role" });
    await waitFor(() => h1Focused("App access for Bob"));
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Revoke Lead from Bob" }),
    );
    await user.click(
      within(screen.getByRole("dialog", { name: "Revoke Lead from Bob?" }))
        .getByRole("button", { name: "Revoke role" }),
    );
    await screen.findByRole("heading", { name: "No roles yet" });
    await waitFor(() =>
      assert(
        document.activeElement ===
          screen.getByRole("heading", { name: "Roles", level: 2 }),
      )
    );
  });

  it("moves focus to the page heading when the screen settles on a missing member, a failed load, or a refusal", async () => {
    const gone = mount(
      <MemberAccessView userId="bob" />,
      (path) =>
        Promise.resolve(
          path.endsWith("/members/bob/roles")
            ? { status: 404, body: { error: "refused_by_tenant" } }
            : { status: 200, body: { members: [], roles: vocabulary } },
        ),
    );
    await screen.findByRole("heading", { name: "Member not found" });
    await waitFor(() => h1Focused("App access"));
    gone.unmount();

    mount(
      <MemberAccessView userId="bob" />,
      (path) =>
        Promise.resolve(
          path.endsWith("/member-roles")
            ? { status: 502, body: null }
            : accessAnswer(path, { held: [lead] }),
        ),
    );
    await screen.findByRole("button", { name: "Retry" });
    await waitFor(() => h1Focused("App access for Bob"));
  });

  it("moves focus to the page heading for a plain member, who sends no request", async () => {
    const state = workspace();
    state.active = { ...active, roles: ["member"] };
    mount(
      <MemberAccessView userId="bob" />,
      () => Promise.reject(new Error("no request")),
      state,
    );
    await waitFor(() => h1Focused("App access"));
  });

  it("returns focus to the Roles heading when a retry succeeds", async () => {
    let failing = true;
    mount(
      <MemberAccessView userId="bob" />,
      (path) =>
        Promise.resolve(
          failing && path === `${MEMBER}/roles`
            ? { status: 502, body: null }
            : accessAnswer(path, { held: [lead] }),
        ),
    );
    const retry = await screen.findByRole("button", { name: "Retry" });
    failing = false;
    await userEvent.setup().click(retry);
    await screen.findByRole("button", { name: "Grant role" });
    await waitFor(() =>
      assert(
        document.activeElement ===
          screen.getByRole("heading", { name: "Roles", level: 2 }),
      )
    );
  });

  it("keeps the heading outline whole: Member not found is an h2 outside the Roles section, and No roles yet is an h3 inside it", async () => {
    const gone = mount(
      <MemberAccessView userId="bob" />,
      (path) =>
        Promise.resolve(
          path.endsWith("/members/bob/roles")
            ? { status: 404, body: { error: "refused_by_tenant" } }
            : { status: 200, body: { members: [], roles: vocabulary } },
        ),
    );
    await screen.findByRole("heading", { name: "Member not found", level: 2 });
    assertFalse(screen.queryByRole("region", { name: "Roles" }));
    assertFalse(screen.queryByRole("heading", { name: "Roles" }));
    gone.unmount();

    mount(
      <MemberAccessView userId="bob" />,
      accessClient({ held: [] }, () => Promise.reject(new Error("no write"))),
    );
    await screen.findByRole("heading", { name: "No roles yet", level: 3 });
    assert(screen.getByRole("region", { name: "Roles" }));
  });

  it("explains a member the held-roles answer calls unknown, though the roster still lists them", async () => {
    mount(
      <MemberAccessView userId="bob" />,
      (path) =>
        Promise.resolve(
          path === "/api/organizations/acme/members"
            ? {
              status: 200,
              body: {
                members: [{ userId: "bob", name: "Bob", role: "member" }],
              },
            }
            : { status: 404, body: { error: "refused_by_tenant" } },
        ),
    );
    await screen.findByRole("heading", { name: "Member not found" });
    assertFalse(screen.queryByRole("button", { name: "Grant role" }));
    assertFalse(screen.queryByRole("button", { name: "Retry" }));
  });

  it("promises a later re-grant only for a role the grant picker offers", async () => {
    const organizationRole: HeldRole = {
      id: "role-auditor",
      builtInRole: null,
      name: "Auditor",
    };
    const builtIn: HeldRole = { id: null, builtInRole: "admin", name: "Admin" };
    mount(
      <MemberAccessView userId="bob" />,
      accessClient(
        { held: [lead, organizationRole, builtIn] },
        () => Promise.reject(new Error("no write")),
      ),
    );
    const user = userEvent.setup();
    const sentence = "You can grant it again later.";
    async function askToRevoke(role: string): Promise<string> {
      await user.click(
        await screen.findByRole("button", { name: `Revoke ${role} from Bob` }),
      );
      const dialog = screen.getByRole("dialog", {
        name: `Revoke ${role} from Bob?`,
      });
      const description = dialog.textContent ?? "";
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      return description;
    }
    assertStringIncludes(await askToRevoke("Lead"), sentence);
    assertFalse((await askToRevoke("Auditor")).includes(sentence));
    assertFalse((await askToRevoke("Admin")).includes(sentence));
  });

  it("words a refusal as a danger notice and a success as a plain one", async () => {
    let answer: ApiAnswer = { status: 403, body: { error: "refused" } };
    mount(
      <MemberAccessView userId="bob" />,
      accessClient({ held: [lead] }, () => Promise.resolve(answer)),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Grant role" }));
    await screen.findAllByText("You cannot grant Reviewer. Ask an owner.");
    assert(document.querySelector("section .text-danger-ink"));
    answer = { status: 201, body: { assignment: {} } };
    await user.click(await screen.findByRole("button", { name: "Grant role" }));
    await screen.findAllByText("Granted Reviewer to Bob.");
    assertFalse(document.querySelector("section .text-danger-ink"));
  });

  it("words a grant as a plain notice even when the reload then finds the member gone", async () => {
    let gone = false;
    mount(
      <MemberAccessView userId="bob" />,
      (path, init) => {
        if (init?.method) {
          gone = true;
          return Promise.resolve({ status: 201, body: { assignment: {} } });
        }
        return Promise.resolve(
          gone && path === `${MEMBER}/roles`
            ? { status: 404, body: { error: "refused_by_tenant" } }
            : accessAnswer(path, { held: [lead] }),
        );
      },
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Grant role" }));
    await screen.findByRole("heading", { name: "Member not found" });
    assert(screen.getAllByText("Granted Reviewer to Bob.").length > 0);
    assertFalse(document.querySelector(".text-danger-ink"));
  });

  it("reloads the grantable roles as well as the held ones when a grant finds the role gone", async () => {
    const requested: string[] = [];
    mount(
      <MemberAccessView userId="bob" />,
      accessClient(
        { held: [lead] },
        () => Promise.resolve({ status: 404, body: null }),
        requested,
      ),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Grant role" }));
    await waitFor(() =>
      assertEquals(
        requested.filter((path) => path.endsWith("/member-roles")).length,
        2,
      )
    );
    assertEquals(
      requested.filter((path) => path === `${MEMBER}/roles`).length,
      2,
    );
  });

  it("links each person's app access from the roster for a manager, and for nobody else", async () => {
    const roster = {
      members: [
        {
          id: "grant-bob",
          userId: "bob",
          role: "member",
          name: "Bob",
          email: null,
          acceptedAt: "2026-09-01T00:00:00.000Z",
        },
        {
          id: "grant-ada",
          userId: "ada",
          role: "owner",
          name: "Ada",
          email: null,
          acceptedAt: "2026-09-01T00:00:00.000Z",
        },
      ],
      invitations: [],
    };
    const answer = () => Promise.resolve({ status: 200, body: roster });
    const manager = mount(<Members />, answer);
    await screen.findByText("Bob");
    assertEquals(
      screen.getByRole("link", { name: "App access for Bob" }).getAttribute(
        "href",
      ),
      "/app/settings/members/bob",
    );
    assert(
      screen.getByRole("link", { name: "App access for Bob" }).classList
        .contains("whitespace-nowrap"),
      "the two-word link stays on one line beside the Remove button at 320px",
    );
    assert(
      screen.getByRole("link", { name: "App access for Ada" }),
      "a manager may change their own app access, which is how the README's first grant is made",
    );
    manager.unmount();
    const state = workspace();
    state.active = { ...active, roles: ["member"] };
    mount(<Members />, answer, state);
    await screen.findByText("Bob");
    assertFalse(screen.queryByRole("link", { name: /^App access for / }));
  });
});
