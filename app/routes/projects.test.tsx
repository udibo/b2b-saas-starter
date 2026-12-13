import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub, Outlet, useActionData, useLoaderData } from "react-router";
import { describe, expect, it } from "vitest";

import { renderPage, routeArgs, WORKSPACE } from "../../test/render.tsx";
import { pageRequest, routeContext } from "../../test/route-context.ts";
import { LiveRegion } from "../components/ui.tsx";
import type { Route } from "./+types/project";
import ProjectNew, { action, loader as newProjectLoader } from "./project-new.tsx";
import Project, { action as archive, loader as projectLoader } from "./project.tsx";
import Projects, { loader } from "./projects.tsx";
import type { ListedProject } from "./projects.tsx";

const ROADMAP: ListedProject = {
  id: "p1",
  name: "Roadmap",
  organizationId: "org-1",
  archived: false,
};
const SHIPPED: ListedProject = {
  id: "p2",
  name: "Shipped",
  organizationId: "org-2",
  archived: true,
};

describe("projects loader", () => {
  it("passes the list through and says when the account cannot see projects", async () => {
    const allowed = routeContext(() => ({
      status: 200,
      body: { projects: [ROADMAP], canCreate: true },
    }));
    expect(await loader(routeArgs(pageRequest("/app/projects"), allowed.context))).toEqual({
      allowed: true,
      projects: [ROADMAP],
      canCreate: true,
    });
    expect(allowed.calls[0]?.path).toBe("/api/projects");
    const refused = routeContext(() => ({ status: 403, body: {} }));
    expect(await loader(routeArgs(pageRequest("/app/projects"), refused.context))).toEqual({
      allowed: false,
    });
  });
});

describe("Projects page", () => {
  it("lists each project with its organization and offers New project only when allowed", async () => {
    renderPage(Projects, {
      loaderData: { allowed: true, projects: [ROADMAP, SHIPPED], canCreate: true },
    });
    expect(screen.getByRole("link", { name: "Roadmap" })).toHaveAttribute(
      "href",
      "/app/projects/p1",
    );
    const [roadmap, shipped] = screen.getAllByRole("listitem");
    expect(roadmap).toHaveTextContent("RoadmapAcme");
    expect(shipped).toHaveTextContent("ShippedArchived · Initech");
    expect(screen.getByRole("link", { name: "New project" })).toHaveAttribute(
      "href",
      "/app/projects/new",
    );
  });

  it("labels a cross-organization listing and leaves unknown organization names empty", () => {
    renderPage(
      Projects,
      {
        loaderData: {
          allowed: true,
          projects: [{ ...ROADMAP, organizationId: "missing" }],
          canCreate: false,
        },
      },
      { workspace: { ...WORKSPACE, activeOrganization: null } },
    );
    expect(screen.getByText("Every organization you belong to")).toBeVisible();
    expect(screen.getByRole("listitem").textContent).toBe("Roadmap");
  });

  it("shows read-only projects with no New project", async () => {
    renderPage(Projects, {
      loaderData: { allowed: true, projects: [ROADMAP], canCreate: false },
    });
    expect(screen.queryByRole("link", { name: "New project" })).not.toBeInTheDocument();
  });

  it("invites the first project when there are none and the account may create one", async () => {
    renderPage(Projects, { loaderData: { allowed: true, projects: [], canCreate: true } });
    expect(screen.getByRole("link", { name: "New project" })).toHaveAttribute(
      "href",
      "/app/projects/new",
    );
    expect(screen.getByText("Create the first project for your team.")).toBeInTheDocument();
  });

  it("says projects will appear when there are none and the account may only read", async () => {
    renderPage(Projects, { loaderData: { allowed: true, projects: [], canCreate: false } });
    expect(screen.getByText("Projects your team creates will appear here.")).toBeInTheDocument();
  });

  it("explains a refusal without naming how access works", async () => {
    renderPage(Projects, { loaderData: { allowed: false } });
    expect(screen.getByText(/Ask an administrator of your team for access\./)).toBeVisible();
  });
});

describe("new project action", () => {
  const post = (name: string) =>
    new Request("http://localhost:8007/app/projects/new", {
      method: "POST",
      body: new URLSearchParams({ name }),
    });

  it("refuses a name the API would refuse before calling it", async () => {
    const { context, calls } = routeContext(() => ({ status: 201 }));
    expect(await action(routeArgs(post("  "), context))).toEqual({
      fieldError: "Enter a project name.",
    });
    expect(calls).toEqual([]);
  });

  it("creates the project and opens it", async () => {
    const { context, calls } = routeContext(() => ({
      status: 201,
      body: { project: { id: "p9" } },
    }));
    const response = (await action(routeArgs(post(" Launch "), context))) as Response;
    expect(calls[0]).toMatchObject({
      method: "POST",
      path: "/api/projects",
      body: { name: "Launch" },
    });
    expect(response.headers.get("location")).toBe("/app/projects/p9");
  });

  it("words each refusal the API can give", async () => {
    const answers = [
      [
        { status: 400, body: { code: "invalid_project_name", reason: "missing" } },
        { fieldError: "Enter a project name." },
      ],
      [
        { status: 400, body: { code: "invalid_project_name", reason: "too_long" } },
        { fieldError: "Use a name of 100 characters or fewer." },
      ],
      [
        { status: 400, body: { code: "organization_required" } },
        { error: "Choose an organization to work in before creating a project." },
      ],
      [
        { status: 403, body: {} },
        { error: "Your account can't create projects in this organization." },
      ],
    ] as const;
    for (const [answer, expected] of answers) {
      const { context } = routeContext(() => answer);
      expect(await action(routeArgs(post("Launch"), context))).toEqual(expected);
    }
  });

  it("asks whether the account may create a project, and reads a refusal as no", async () => {
    const allowed = routeContext(() => ({ status: 200, body: { projects: [], canCreate: true } }));
    expect(
      await newProjectLoader(routeArgs(pageRequest("/app/projects/new"), allowed.context)),
    ).toEqual({
      canCreate: true,
    });
    expect(allowed.calls[0]).toMatchObject({ method: "GET", path: "/api/projects" });
    const refused = routeContext(() => ({ status: 403, body: {} }));
    expect(
      await newProjectLoader(routeArgs(pageRequest("/app/projects/new"), refused.context)),
    ).toEqual({
      canCreate: false,
    });
  });

  it("asks someone acting in no organization to choose one before creating a project", () => {
    renderPage(
      ProjectNew,
      { loaderData: { canCreate: false } },
      { workspace: { ...WORKSPACE, activeOrganization: null } },
    );
    expect(screen.getByText("Choose an organization first")).toBeVisible();
    expect(screen.getByText("Choose an organization to work in first.")).toBeVisible();
  });

  it("opens a blank project form before its first submission", () => {
    renderPage(ProjectNew, { loaderData: { canCreate: true } });
    expect(screen.getByRole("textbox", { name: "Project name" })).not.toHaveAttribute(
      "aria-invalid",
    );
    expect(screen.getByRole("button", { name: "Create project" })).toBeEnabled();
  });

  it("shows no form to an account that may not create a project, saying who can", async () => {
    renderPage(ProjectNew, { loaderData: { canCreate: false } });
    expect(screen.getByText("You can't create projects here")).toBeInTheDocument();
    expect(screen.getByText(/Ask an owner or administrator of Acme/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Project name")).not.toBeInTheDocument();
  });

  it("renders the form with the refusal it came back with, on the name field and focused", async () => {
    renderPage(ProjectNew, {
      loaderData: { canCreate: true },
      actionData: { fieldError: "Enter a project name." },
    });
    const name = screen.getByLabelText("Project name");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Enter a project name.");
    await waitFor(() => expect(name).toHaveFocus());
    expect(screen.getByText("In Acme")).toBeInTheDocument();
  });
});

describe("project page", () => {
  it("loads the project it names, encoded, and lets the API's 404 become the page's", async () => {
    const found = routeContext(() => ({
      status: 200,
      body: { project: ROADMAP, canArchive: true },
    }));
    expect(
      await projectLoader(
        routeArgs(pageRequest("/app/projects/p1"), found.context, { projectId: "a/b" }),
      ),
    ).toEqual({ project: ROADMAP, canArchive: true });
    expect(found.calls[0]?.path).toBe("/api/projects/a%2Fb");
    const missing = routeContext(() => ({ status: 404, body: {} }));
    await expect(
      projectLoader(routeArgs(pageRequest("/app/projects/x"), missing.context, { projectId: "x" })),
    ).rejects.toMatchObject({ init: { status: 404 } });
  });

  it("archives through the API, saying which project it archived, and words a refusal", async () => {
    const post = new Request("http://localhost:8007/app/projects/p1", { method: "POST" });
    const done = routeContext(() => ({
      status: 200,
      body: { project: { ...ROADMAP, archived: true } },
    }));
    expect(await archive(routeArgs(post, done.context, { projectId: "p1" }))).toEqual({
      ok: "Archived Roadmap.",
    });
    expect(done.calls[0]).toMatchObject({ method: "POST", path: "/api/projects/p1/archive" });
    const refused = routeContext(() => ({ status: 403, body: {} }));
    expect(
      await archive(routeArgs(new Request(post), refused.context, { projectId: "p1" })),
    ).toEqual({ error: "Your account can't archive projects in this organization." });
  });

  it("offers Archive behind a confirmation when the live check allowed it", async () => {
    renderPage(Project, { loaderData: { project: ROADMAP, canArchive: true } });
    expect(screen.getByRole("link", { name: "Archive project" })).toHaveAttribute(
      "href",
      "/app/page?confirm=archive",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks before archiving, naming the project and what archiving means", async () => {
    renderPage(
      Project,
      { loaderData: { project: ROADMAP, canArchive: true } },
      { path: "/app/page?confirm=archive" },
    );
    const dialog = screen.getByRole("dialog", { name: "Archive Roadmap?" });
    expect(dialog).toHaveAccessibleDescription(
      "This marks the project as complete. Your team can still read it.",
    );
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute("href", "/app/page");
    expect(screen.getByRole("button", { name: "Archive" })).toHaveAttribute("value", "archive");
  });

  it("names the project's own organization when it differs from the active one", () => {
    renderPage(Project, { loaderData: { project: SHIPPED, canArchive: false } });
    expect(screen.getByText("Initech")).toBeVisible();
    expect(screen.queryByText("Acme")).toBeNull();
  });

  it("renders a visible project without an organization name when the workspace list is stale", () => {
    renderPage(Project, {
      loaderData: { project: { ...ROADMAP, organizationId: "missing" }, canArchive: false },
    });
    expect(screen.getByRole("heading", { name: "Roadmap" })).toBeVisible();
    expect(screen.queryByText("Acme")).toBeNull();
  });

  it("offers no Archive when the live check refused it", async () => {
    renderPage(Project, { loaderData: { project: ROADMAP, canArchive: false } });
    expect(screen.queryByRole("link", { name: "Archive project" })).not.toBeInTheDocument();
  });

  it.each([
    { result: { ok: "Archived Roadmap." }, message: "Archived Roadmap." },
    {
      result: { error: "Your account can't archive projects in this organization." },
      message: "Your account can't archive projects in this organization.",
    },
  ])(
    "announces the archive action outcome '$message' after revalidation",
    async ({ result, message }) => {
      let project = ROADMAP;
      const Stub = createRoutesStub([
        {
          id: "routes/workspace",
          path: "/app",
          loader: () => WORKSPACE,
          HydrateFallback: () => null,
          Component: () => (
            <LiveRegion>
              <Outlet />
            </LiveRegion>
          ),
          children: [
            {
              id: "project",
              path: "projects/p1",
              loader: () => ({ project, canArchive: true }),
              action: () => {
                project = { ...ROADMAP, archived: true };
                return result;
              },
              HydrateFallback: () => null,
              Component: function Page() {
                return (
                  <Project
                    {...({
                      loaderData: useLoaderData(),
                      actionData: useActionData(),
                    } as Route.ComponentProps)}
                  />
                );
              },
            },
          ],
        },
      ]);
      const { container } = render(
        <Stub
          initialEntries={["/app/projects/p1?confirm=archive"]}
          hydrationData={{
            loaderData: {
              "routes/workspace": WORKSPACE,
              project: { project: ROADMAP, canArchive: true },
            },
          }}
        />,
      );
      await userEvent.setup().click(await screen.findByRole("button", { name: "Archive" }));
      await waitFor(() =>
        expect(screen.queryByRole("link", { name: "Archive project" })).not.toBeInTheDocument(),
      );
      const region = container.querySelector("[aria-live=polite]");
      await waitFor(() => expect(region?.textContent).toBe(message));
      const notice = screen.getAllByText(message).filter((node) => node !== region);
      expect(notice).toHaveLength(1);
      expect(screen.queryAllByText("This project is archived.")).toHaveLength(
        "ok" in result ? 0 : 1,
      );
    },
  );

  it("says an archived project is archived, and shows a refusal", async () => {
    renderPage(Project, {
      loaderData: { project: { ...ROADMAP, archived: true }, canArchive: true },
      actionData: { error: "Your account can't archive projects in this organization." },
    });
    expect(screen.getByText("This project is archived.")).toBeInTheDocument();
    expect(screen.getByText(/can't archive/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Archive project" })).not.toBeInTheDocument();
  });
});
