import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { errorResponse } from "../../test/render.tsx";
import { APP_NAME, TAGLINE } from "../brand.ts";
import { Logo } from "../components/logo.tsx";
import { ErrorBoundary as RootErrorBoundary } from "../root.tsx";
import { meta as activity } from "./activity.tsx";
import { meta as home } from "./home.tsx";
import { meta as invitation } from "./invitation.tsx";
import { meta as memberAccess } from "./member-access.tsx";
import NotFound, { meta as notFound } from "./not-found.tsx";
import { meta as organizationNew } from "./organization-new.tsx";
import { meta as projectNew } from "./project-new.tsx";
import { meta as project } from "./project.tsx";
import { meta as projects } from "./projects.tsx";
import { meta as settings } from "./settings.tsx";
import { meta as workspace } from "./workspace.tsx";

describe("page titles", () => {
  it("renders the configured starter name next to the decorative mark", () => {
    render(<Logo />);
    const mark = screen.getByText(APP_NAME);
    expect(mark.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("names each page, then the product", () => {
    const titles = [
      activity,
      invitation,
      memberAccess,
      notFound,
      organizationNew,
      projectNew,
      projects,
      settings,
      workspace,
    ].map((pageMeta) => pageMeta()[0]);
    expect(titles).toEqual(
      [
        "Activity",
        "Your invitation",
        "App access",
        "Page not found",
        "New organization",
        "New project",
        "Projects",
        "Settings",
        "Workspace",
      ].map((page) => ({ title: `${page} · ${APP_NAME}` })),
    );
    expect(home()).toEqual([{ title: APP_NAME }, { name: "description", content: TAGLINE }]);
  });

  it("names a project page after the project, and falls back before it loads", () => {
    const loaded = {
      project: { id: "p1", name: "Roadmap", organizationId: "o1", archived: false },
      canArchive: false,
    };
    expect(project({ loaderData: loaded } as unknown as Parameters<typeof project>[0])).toEqual([
      { title: `Roadmap · ${APP_NAME}` },
    ]);
    expect(project({ loaderData: undefined } as unknown as Parameters<typeof project>[0])).toEqual([
      { title: `Project · ${APP_NAME}` },
    ]);
    expect(NotFound()).toBeNull();
  });
});

describe("the root error boundary", () => {
  it("loads the page again when the person asks to try again", async () => {
    let loads = 0;
    const Stub = createRoutesStub([
      {
        id: "root",
        path: "/",
        loader: () => {
          loads += 1;
          return null;
        },
        Component: () => <h1>Recovered</h1>,
        ErrorBoundary: RootErrorBoundary as never,
        HydrateFallback: () => null,
      },
    ]);
    render(
      <Stub initialEntries={["/"]} hydrationData={{ errors: { root: errorResponse(500) } }} />,
    );
    await userEvent.setup().click(screen.getByRole("link", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Recovered" })).toBeInTheDocument();
    expect(loads).toBe(1);
  });
});
