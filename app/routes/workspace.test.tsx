import { render, screen, within } from "@testing-library/react";
import { createRoutesStub, useRouteError } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { errorResponse, routeArgs, WORKSPACE } from "../../test/render.tsx";
import { pageRequest, routeContext, SIGNED_OUT } from "../../test/route-context.ts";
import { HEADLINE, TAGLINE, SUPPORT_EMAIL } from "../brand.ts";
import Home, { loader as homeLoader } from "./home.tsx";
import WorkspaceIndex, { loader as indexLoader } from "./workspace-index.tsx";
import Workspace, { actInHref, ErrorBoundary, loader, useWorkspace } from "./workspace.tsx";

const ORGANIZATIONS = WORKSPACE.organizations;

async function thrown(promise: Promise<unknown>): Promise<Response> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
  throw new Error("expected a thrown response");
}

describe("workspace loader", () => {
  it("names the person and the organization the credential acts in", async () => {
    const { context } = routeContext(() => ({
      status: 200,
      body: { organizations: ORGANIZATIONS, activeOrganizationId: "org-2" },
    }));
    expect(await loader(routeArgs(pageRequest("/app/projects"), context))).toEqual({
      ended: false,
      name: "Ada Lovelace",
      organizations: ORGANIZATIONS,
      activeOrganization: ORGANIZATIONS[1],
      notice: null,
      supportSession: false,
    });
  });

  it("says when someone from support is signed in as the person", async () => {
    const { context } = routeContext(
      () => ({ status: 200, body: { organizations: ORGANIZATIONS, activeOrganizationId: null } }),
      {
        session: {
          isAuthenticated: true,
          user: { sub: "user-1", name: "Ada Lovelace" },
          actor: { sub: "operator-1" },
        },
      },
    );
    expect(await loader(routeArgs(pageRequest("/app/projects"), context))).toMatchObject({
      supportSession: true,
    });
  });

  it("explains a refused organization switch the sign-in came back with", async () => {
    const { context } = routeContext(() => ({
      status: 200,
      body: { organizations: ORGANIZATIONS, activeOrganizationId: "org-1" },
    }));
    expect(
      await loader(
        routeArgs(pageRequest("/app/projects?organization-switch=unavailable"), context),
      ),
    ).toMatchObject({ notice: expect.stringContaining("no longer be available") });
  });

  it("explains when silent sign-in needs the person to sign in again", async () => {
    const { context } = routeContext(() => ({
      status: 200,
      body: { organizations: ORGANIZATIONS, activeOrganizationId: null },
    }));
    expect(
      await loader(routeArgs(pageRequest("/app/projects?sign-in=interactive"), context)),
    ).toMatchObject({ notice: "Sign in again to finish opening your organization." });
  });

  it("reads memberships from the organization API and supplies a name for a profile without one", async () => {
    const { context, calls } = routeContext(
      () => ({ status: 200, body: { organizations: [], activeOrganizationId: null } }),
      { session: { isAuthenticated: true, user: { sub: "u1" } } },
    );
    expect(await loader(routeArgs(pageRequest("/app"), context))).toMatchObject({
      name: "Your account",
    });
    expect(calls.map(({ method, path }) => [method, path])).toEqual([
      ["GET", "/api/organizations"],
    ]);
  });

  it("acts in no organization when the credential names none it lists", async () => {
    const { context } = routeContext(() => ({
      status: 200,
      body: { organizations: ORGANIZATIONS, activeOrganizationId: null },
    }));
    expect(await loader(routeArgs(pageRequest("/app"), context))).toMatchObject({
      activeOrganization: null,
    });
  });

  it("sends a signed-out visitor to sign in, and says a dead session ended", async () => {
    const out = routeContext(() => ({ status: 200 }), { session: SIGNED_OUT });
    expect(
      (await thrown(loader(routeArgs(pageRequest("/app/activity"), out.context)))).headers.get(
        "location",
      ),
    ).toBe(`/auth/login?return_to=${encodeURIComponent("/app/activity")}`);
    const ended = routeContext(() => ({ status: 200 }), {
      session: SIGNED_OUT,
      sessionEnded: true,
    });
    expect(await loader(routeArgs(pageRequest("/app"), ended.context))).toEqual({ ended: true });
    expect(ended.calls).toEqual([]);
  });
});

describe("Workspace layout", () => {
  function renderWorkspace(loaderData: unknown, path = "/app/projects"): void {
    const Stub = createRoutesStub([
      {
        id: "routes/workspace",
        path: "/app",
        Component: () => (
          <Workspace {...({ loaderData } as unknown as Parameters<typeof Workspace>[0])} />
        ),
        HydrateFallback: () => null,
        children: [{ path: "projects", Component: () => <h1>Projects page</h1> }],
      },
    ]);
    render(<Stub initialEntries={[path]} />);
  }

  it("tells someone from support whose account they are signed in to, and nothing on the person's own sign-in", () => {
    renderWorkspace({ ...WORKSPACE, supportSession: true });
    expect(
      screen.getByText(/Support session: you are signed in as Ada Lovelace, with their permission/),
    ).toBeVisible();
  });

  it("shows no support notice on the person's own sign-in", () => {
    renderWorkspace(WORKSPACE);
    expect(screen.queryByText(/Support session/)).not.toBeInTheDocument();
  });

  it("switches organization through this app's own sign-in, marking the active one", async () => {
    renderWorkspace(WORKSPACE);
    const switcher = screen.getByRole("navigation", { name: "Organizations" });
    expect(within(switcher).getByRole("link", { name: "Acme" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(within(switcher).getByRole("link", { name: "Initech" })).toHaveAttribute(
      "href",
      actInHref("initech"),
    );
    expect(within(switcher).getByRole("link", { name: "Initech" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(within(switcher).getByRole("link", { name: "Acme" })).toHaveClass("font-semibold");
    expect(within(switcher).getByRole("link", { name: "Initech" })).toHaveClass("hover:bg-canvas");
    for (const section of ["Projects", "Activity", "Settings"]) {
      const link = screen.getByRole("link", { name: section });
      expect(link).toHaveAttribute("href", "/app/" + section.toLowerCase());
      expect(link).toHaveClass(section === "Projects" ? "font-semibold" : "hover:bg-canvas");
    }
    expect(within(switcher).getByRole("link", { name: "New organization" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign out" })).toHaveAttribute("href", "/auth/logout");
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Projects page" })).toBeInTheDocument();
  });

  it("offers a fresh organization sign-in for a withheld membership", () => {
    const organization = { ...WORKSPACE.organizations[0]!, stepUpRequired: true, roles: [] };
    renderWorkspace({ ...WORKSPACE, organizations: [organization], activeOrganization: null });
    const link = screen.getByRole("link", { name: organization.name + " (sign in again)" });
    const target = new URL(link.getAttribute("href")!, "https://app.example.com");
    expect(target.pathname).toBe("/auth/login");
    expect(target.searchParams.get("organization")).toBe(organization.slug);
    expect(target.searchParams.get("prompt")).toBe("login");
    expect(link).not.toHaveAttribute("aria-current");
  });

  it("keeps every membership available to switch to when none is active", () => {
    renderWorkspace({ ...WORKSPACE, activeOrganization: null });
    const switcher = within(screen.getByRole("navigation", { name: "Organizations" }));
    for (const { name } of WORKSPACE.organizations) {
      expect(switcher.getByRole("link", { name })).not.toHaveAttribute("aria-current");
    }
  });

  it("explains a page mounted outside the workspace when it asks for workspace data", () => {
    using _log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    function MisplacedPage() {
      return <h1>{useWorkspace().name}</h1>;
    }
    function PageError() {
      const error = useRouteError();
      return <h1>{error instanceof Error && error.message}</h1>;
    }
    const Stub = createRoutesStub([
      { path: "/", Component: MisplacedPage, ErrorBoundary: PageError },
    ]);
    render(<Stub initialEntries={["/"]} />);
    expect(
      screen.getByRole("heading", { name: "useWorkspace is for pages inside the workspace." }),
    ).toBeVisible();
  });

  it("shows a name that carries markup as text", async () => {
    renderWorkspace({ ...WORKSPACE, name: '<img src=x onerror="alert(1)">' });
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  it("renders the session-ended page instead of the workspace, signing in again back to the same page", async () => {
    renderWorkspace({ ended: true }, "/app/projects?view=all");
    expect(screen.getByRole("heading", { name: "Your session ended" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Organizations" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      `/auth/login?return_to=${encodeURIComponent("/app/projects?view=all")}`,
    );
  });

  it("builds a sign-in link that acts in an organization and lands where asked", () => {
    expect(
      new URL(actInHref("acme", "/app/settings", true), "https://app.example").searchParams.get(
        "prompt",
      ),
    ).toBe("login");
    expect(actInHref("acme")).toBe("/auth/login?organization=acme&return_to=%2Fapp%2Fprojects");
    expect(actInHref("acme", "/app/settings")).toBe(
      `/auth/login?${new URLSearchParams({ organization: "acme", return_to: "/app/settings" })}`,
    );
  });

  it("gives a page that answered not found its heading and the skip link's target", async () => {
    const Stub = createRoutesStub([
      {
        id: "page",
        path: "/app",
        Component: () => null,
        ErrorBoundary: ErrorBoundary as never,
      },
    ]);
    render(
      <Stub initialEntries={["/app"]} hydrationData={{ errors: { page: errorResponse(404) } }} />,
    );
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });

  it("sends /app to the projects page", () => {
    expect(indexLoader().headers.get("location")).toBe("/app/projects");
    expect(WorkspaceIndex()).toBeNull();
  });
});

describe("Home", () => {
  it("says why a sign-in came back without completing", () => {
    const { context } = routeContext(() => ({ status: 200 }), { session: SIGNED_OUT });
    expect(homeLoader(routeArgs(pageRequest("/?sign-in=failed"), context))).toEqual({
      notice: "Sign-in did not complete. Please try again.",
    });
    expect(
      homeLoader(routeArgs(pageRequest("/?organization-switch=unavailable"), context)).notice,
    ).toContain("no longer be available");
    expect(homeLoader(routeArgs(pageRequest("/"), context)).notice).toBeNull();
  });

  it("sends a visitor with a session, live or ended, on to the workspace with the query", () => {
    const live = routeContext(() => ({ status: 200 }));
    const ended = routeContext(() => ({ status: 200 }), {
      session: SIGNED_OUT,
      sessionEnded: true,
    });
    for (const { context } of [live, ended]) {
      let caught: unknown;
      try {
        homeLoader(routeArgs(pageRequest("/?organization-switch=unavailable"), context));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Response);
      expect((caught as Response).headers.get("location")).toBe(
        "/app/projects?organization-switch=unavailable",
      );
    }
  });

  it("offers sign-in to a visitor, with the notice", async () => {
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <Home
            {...({
              loaderData: { notice: "Sign-in did not complete." },
            } as unknown as Parameters<typeof Home>[0])}
          />
        ),
        HydrateFallback: () => null,
      },
    ]);
    render(<Stub initialEntries={["/"]} />);
    expect(screen.getByRole("link", { name: SUPPORT_EMAIL })).toHaveAttribute(
      "href",
      "mailto:" + SUPPORT_EMAIL,
    );
    const heading = screen.getByRole("heading", { level: 1, name: HEADLINE });
    expect(heading).toBeVisible();
    expect(heading).toHaveAccessibleName(/\S/);
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("main").querySelector('svg[aria-hidden="true"]')).toBeVisible();
    expect(screen.getByRole("contentinfo")).toHaveTextContent(`Questions? ${SUPPORT_EMAIL}`);
    expect(screen.getByText(TAGLINE)).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
    expect(screen.getByText("Sign-in did not complete.")).toBeVisible();
  });
});
