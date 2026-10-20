import { describe, expect, it } from "vitest";

import { formPost, pageRequest, routeContext, SIGNED_OUT } from "../../test/route-context.ts";
import { activeOrganizationBase, callApi, expectOk, signInRedirect } from "./api.server.ts";

describe("callApi", () => {
  it("calls the API as the browser would: the visitor's cookie and the session's CSRF header", async () => {
    const { context, calls, setCookies } = routeContext(() => ({
      status: 200,
      body: { ok: true },
    }));
    const answer = await callApi(pageRequest("/app/projects"), context, "/api/projects");
    expect(answer).toEqual({ status: 200, body: { ok: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe("/api/projects");
    expect(calls[0]?.headers.get("cookie")).toBe("oauth2_session=abc");
    expect(calls[0]?.headers.get("x-csrf")).toBe("1");
    expect(setCookies).toEqual(["refreshed=1; Path=/"]);
  });

  it("sends a JSON body on a write from an action", async () => {
    const { context, calls } = routeContext(() => ({ status: 201, body: {} }));
    await callApi(formPost("/app/projects/new", {}), context, "/api/projects", {
      method: "POST",
      body: { name: "Launch" },
    });
    expect(calls[0]).toMatchObject({ method: "POST", body: { name: "Launch" } });
    expect(calls[0]?.headers.get("content-type")).toBe("application/json");
  });

  it("refuses a write while handling a GET, because any link can trigger a loader", async () => {
    const { context, calls } = routeContext(() => ({ status: 200 }));
    await expect(
      callApi(pageRequest("/app"), context, "/api/projects", { method: "POST" }),
    ).rejects.toThrow("while handling a GET request");
    expect(calls).toEqual([]);
  });

  it("ends a page's loading with a 401 once the session has ended, instead of a sign-in redirect", async () => {
    const { context } = routeContext(() => ({ status: 401, body: {} }), {
      session: SIGNED_OUT,
      sessionEnded: true,
    });
    await expect(
      callApi(pageRequest("/app/projects"), context, "/api/projects"),
    ).rejects.toMatchObject({
      init: { status: 401 },
    });
  });

  it("reads an empty answer as a null body", async () => {
    const { context } = routeContext(() => ({ status: 204 }));
    expect(await callApi(formPost("/app", {}), context, "/api/x", { method: "DELETE" })).toEqual({
      status: 204,
      body: null,
    });
  });
});

describe("expectOk", () => {
  it("returns a 2xx body", () => {
    expect(expectOk(pageRequest("/app"), { status: 200, body: 1 })).toBe(1);
  });

  it("sends a 401 to sign in, coming back to the page, as a document navigation", () => {
    let thrown: unknown;
    try {
      expectOk(pageRequest("/app/projects?x=1"), { status: 401, body: null });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).headers.get("location")).toBe(
      `/auth/login?return_to=${encodeURIComponent("/app/projects?x=1")}`,
    );
    expect((thrown as Response).headers.get("x-remix-reload-document")).toBe("true");
  });

  it("turns any other status into the route's error with that status", () => {
    expect(() => expectOk(pageRequest("/app"), { status: 502, body: null })).toThrow(
      expect.objectContaining({ init: expect.objectContaining({ status: 502 }) }),
    );
  });
});

describe("activeOrganizationBase", () => {
  it("names the organization the person acts in, and 404s when they act in none", async () => {
    const acting = routeContext(() => ({ status: 200, body: { activeOrganizationId: "org 1" } }));
    expect(await activeOrganizationBase(pageRequest("/app"), acting.context)).toBe(
      "/api/organizations/org%201",
    );
    const none = routeContext(() => ({ status: 200, body: { activeOrganizationId: null } }));
    await expect(activeOrganizationBase(pageRequest("/app"), none.context)).rejects.toMatchObject({
      init: { status: 404 },
    });
  });
});

describe("signInRedirect", () => {
  it("keeps the page and its query as the place to come back to", () => {
    expect(
      signInRedirect(pageRequest("/invitation?organization-invite=x")).headers.get("location"),
    ).toBe(`/auth/login?return_to=${encodeURIComponent("/invitation?organization-invite=x")}`);
  });
});
