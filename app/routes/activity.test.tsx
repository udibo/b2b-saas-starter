import { render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { errorResponse, renderPage, routeArgs } from "../../test/render.tsx";
import { pageRequest, routeContext } from "../../test/route-context.ts";
import { loadErrorCopy } from "../components/load-error.tsx";
import Activity, { describeEvent, ErrorBoundary as ActivityError, loader } from "./activity.tsx";
import { ErrorBoundary as MemberAccessError } from "./member-access.tsx";
import { loader as notFound } from "./not-found.tsx";
import { ErrorBoundary as ProjectError } from "./project.tsx";
import { ErrorBoundary } from "./projects.tsx";
import { ErrorBoundary as SettingsError } from "./settings.tsx";

describe("Activity", () => {
  it("names events by what happened", () => {
    const changes = [
      ["admin.organization.delete", "Organization deleted"],
      ["admin.organization.invitation.created", "Invitation sent"],
      ["admin.organization.invitation.revoked", "Invitation withdrawn"],
      ["admin.organization.member.invited", "Member invited"],
      ["admin.organization.role.create", "Role created"],
      ["admin.organization.member.revoked", "Member removed"],
      ["admin.organization.member.role_changed", "Member role changed"],
      ["admin.organization.role.update", "Role updated"],
      ["admin.organization.role.delete", "Role deleted"],
    ] as const;
    for (const [event, label] of changes) expect(describeEvent(event)).toBe(label);
    expect(describeEvent("admin.organization.create")).toBe("Organization created");
    expect(describeEvent("admin.organization.update")).toBe("Organization updated");
    expect(describeEvent("admin.organization.member.accepted")).toBe("Member joined");
    expect(describeEvent("admin.organization.invitation.declined")).toBe("Invitation declined");
    expect(describeEvent("admin.organization.member.declined")).toBe("Invitation declined");
    expect(describeEvent("webhook.test")).toBe("Test delivery");
    expect(describeEvent("admin.organization.something.new")).toBe("Organization changed");
  });

  it("loads the feed through the API", async () => {
    const { context, calls } = routeContext(() => ({
      status: 200,
      body: { webhooksConnected: true, activity: [] },
    }));
    expect(await loader(routeArgs(pageRequest("/app/activity"), context))).toEqual({
      webhooksConnected: true,
      activity: [],
    });
    expect(calls[0]?.path).toBe("/api/activity");
  });

  it("lists entries newest first with the organization they were about", async () => {
    renderPage(Activity, {
      loaderData: {
        webhooksConnected: true,
        activity: [
          {
            deliveryId: "d2",
            type: "admin.organization.update",
            occurredAt: "2026-10-11T12:00:00.000Z",
            organizationId: "org-1",
          },
          {
            deliveryId: "d1b",
            type: "admin.organization.update",
            occurredAt: "2026-10-11T11:00:00.000Z",
            organizationId: "no-longer-listed",
          },
          {
            deliveryId: "d1",
            type: "admin.organization.create",
            occurredAt: "2026-10-10T12:00:00.000Z",
            organizationId: null,
          },
        ],
      },
    });
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Organization updated");
    expect(items[0]).toHaveTextContent("Acme ·");
    for (const item of items.slice(1)) {
      const time = item.querySelector("time");
      expect(time?.parentElement?.textContent).toBe(time?.textContent);
    }
    expect(items[2]).toHaveTextContent("Organization created");
  });

  it("says activity is not connected, and is empty, until deliveries arrive", async () => {
    renderPage(Activity, { loaderData: { webhooksConnected: false, activity: [] } });
    expect(screen.getByText(/Activity is not connected yet/)).toBeInTheDocument();
    expect(screen.getByText("No activity yet")).toBeInTheDocument();
  });
});

describe("load errors", () => {
  it.each([
    ["activity", ActivityError],
    ["member access", MemberAccessError],
    ["project", ProjectError],
    ["settings", SettingsError],
  ] as const)("renders the %s route's own missing-page response", (_page, Boundary) => {
    const Stub = createRoutesStub([
      { id: "page", path: "/", Component: () => null, ErrorBoundary: Boundary as never },
    ]);
    render(
      <Stub initialEntries={["/"]} hydrationData={{ errors: { page: errorResponse(404) } }} />,
    );
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
  });

  it("ends an unknown path in a 404", () => {
    expect(() => notFound()).toThrow(
      expect.objectContaining({ init: expect.objectContaining({ status: 404 }) }),
    );
  });

  it("asks a person to try again, or write in, when the reason is unknown", () => {
    expect(loadErrorCopy(new Error("boom")).detail).toContain("Try again");
  });

  it("renders a retry for a route that answered not found", async () => {
    const Stub = createRoutesStub([
      {
        id: "page",
        path: "/app/projects",
        Component: () => null,
        ErrorBoundary: ErrorBoundary as never,
        HydrateFallback: () => null,
      },
    ]);
    render(
      <Stub
        initialEntries={["/app/projects"]}
        hydrationData={{ errors: { page: errorResponse(404) } }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
      "href",
      "/app/projects",
    );
    expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
  });

  it("names a refusal and anything else", async () => {
    const Stub = createRoutesStub([
      {
        id: "forbidden",
        path: "/forbidden",
        Component: () => null,
        ErrorBoundary: ErrorBoundary as never,
        HydrateFallback: () => null,
      },
      {
        id: "broken",
        path: "/broken",
        Component: () => null,
        ErrorBoundary: ErrorBoundary as never,
        HydrateFallback: () => null,
      },
    ]);
    const first = render(
      <Stub
        initialEntries={["/forbidden"]}
        hydrationData={{ errors: { forbidden: errorResponse(403) } }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Not available" })).toBeInTheDocument();
    first.unmount();
    render(
      <Stub
        initialEntries={["/broken"]}
        hydrationData={{ errors: { broken: new Error("boom") } }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeInTheDocument();
  });
});
