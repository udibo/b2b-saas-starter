import { describe, expect, it } from "vitest";

import { pageRequest, routeContext } from "../../test/route-context.ts";
import { activeOrganizationBase } from "./active-organization.server.ts";

describe("activeOrganizationBase", () => {
  it("names the organization the person acts in, and 404s when they act in none", async () => {
    const acting = routeContext(() => ({ status: 200, body: { activeOrganizationId: "org 1" } }));
    expect(await activeOrganizationBase(pageRequest("/app"), acting.context)).toBe(
      "/api/organizations/org%201",
    );
    expect(acting.calls.map(({ method, path }) => [method, path])).toEqual([
      ["GET", "/api/organizations"],
    ]);
    const none = routeContext(() => ({ status: 200, body: { activeOrganizationId: null } }));
    await expect(activeOrganizationBase(pageRequest("/app"), none.context)).rejects.toMatchObject({
      init: { status: 404 },
    });
  });
});
