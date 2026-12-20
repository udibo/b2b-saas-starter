import { render, screen } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import type { ComponentType } from "react";
import { createRoutesStub, Outlet } from "react-router";
import type { ErrorResponse, RouterContextProvider } from "react-router";

import type { WorkspaceData } from "../app/routes/workspace.tsx";

export const WORKSPACE: WorkspaceData = {
  ended: false,
  name: "Ada Lovelace",
  organizations: [
    { id: "org-1", slug: "acme", name: "Acme", roles: ["owner"] },
    { id: "org-2", slug: "initech", name: "Initech", roles: ["member"] },
  ],
  activeOrganization: { id: "org-1", slug: "acme", name: "Acme", roles: ["owner"] },
  notice: null,
  supportSession: false,
};

/** The arguments React Router hands a loader or action, for calling one directly. */
export function routeArgs(
  request: Request,
  context: RouterContextProvider,
  params: Record<string, string> = {},
): never {
  const url = new URL(request.url);
  return { request, url, pattern: url.pathname, params, context } as never;
}

/**
 * The error a loader that threw `data(null, { status })` hands its error
 * boundary, for a test's `hydrationData.errors`: `isRouteErrorResponse`
 * accepts it.
 */
export function errorResponse(status: number, data: unknown = null): ErrorResponse {
  const response = { status, statusText: "", internal: false, data };
  return response;
}

/**
 * Renders a workspace page as React Router would, under the workspace layout's
 * loader data, with the props its generated types give it, already in the
 * document when it returns.
 */
export function renderPage<Props>(
  Page: ComponentType<Props>,
  props: Record<string, unknown>,
  options: { path?: string; workspace?: WorkspaceData } = {},
): RenderResult {
  const path = options.path ?? "/app/page";
  const workspace = options.workspace ?? WORKSPACE;
  const Stub = createRoutesStub([
    {
      id: "routes/workspace",
      path: "/app",
      loader: () => workspace,
      Component: Outlet,
      HydrateFallback: () => null,
      children: [
        {
          path: "*",
          Component: () => <Page {...(props as Props & object)} />,
          HydrateFallback: () => null,
        },
      ],
    },
  ]);
  const result = render(
    <Stub
      initialEntries={[path]}
      hydrationData={{ loaderData: { "routes/workspace": workspace } }}
    />,
  );
  screen.getAllByRole("heading");
  return result;
}
