import { data } from "react-router";
import type { RouterContextProvider } from "react-router";

import { callApi, expectOk } from "./api.server.ts";

/** The organization the signed-in person acts in, or `null`. */
export async function activeOrganizationId(
  request: Request,
  context: Readonly<RouterContextProvider>,
): Promise<string | null> {
  const answer = expectOk(
    request,
    await callApi<{ activeOrganizationId: string | null }>(request, context, "/api/organizations"),
  );
  return answer.activeOrganizationId;
}

/** The API path of the organization the person acts in; a 404 when they act in none. */
export async function activeOrganizationBase(
  request: Request,
  context: Readonly<RouterContextProvider>,
): Promise<string> {
  const organizationId = await activeOrganizationId(request, context);
  if (!organizationId) throw data(null, { status: 404 });
  return `/api/organizations/${encodeURIComponent(organizationId)}`;
}
