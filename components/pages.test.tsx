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
import { MemoryRouter } from "react-router";
import type { ApiAnswer } from "@/api-client.ts";
import { type ApiClient, ApiContext } from "./api-context.ts";
import { LiveRegion } from "./ui.tsx";
import { type Workspace, WorkspaceContext } from "./workspace-context.tsx";
import Projects from "@/routes/app/projects/index.tsx";
import { ProjectDetailView } from "@/routes/app/projects/[projectId].tsx";
import Activity from "@/routes/app/activity.tsx";
import Members from "@/routes/app/settings/members.tsx";
import OrganizationSettings from "@/routes/app/settings/organization.tsx";
import NewOrganization from "@/routes/app/organizations/new.tsx";
import Invitation, { InvitationOffers } from "@/routes/invitation.tsx";
import { OAuth2Provider } from "@udibo/oauth2/react";
import { browserClient } from "@/oauth2/browser-client.ts";

configure({ asyncUtilTimeout: 10_000 });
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

const cases = [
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
        <AppContext.Provider value={{ hasSession: true, isDevelopment: true }}>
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
      <AppContext.Provider value={{ hasSession: true, isDevelopment: true }}>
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
    const result = mount(<Members />, (_path, init) => {
      if (init?.method === "POST") {
        writes++;
        return sent.promise;
      }
      return Promise.resolve({ status: 200, body: { members: [] } });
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
