import { describe, expect, it } from "vitest";

import { formPost, pageRequest, routeContext, SIGNED_OUT } from "../../test/route-context.ts";
import { requestContext } from "../context.ts";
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

  it("forwards language and user agent only when supplied and leaves a GET without a body type", async () => {
    const { context, calls } = routeContext(() => ({ status: 204 }));
    const present = pageRequest("/app", {
      headers: { "user-agent": "portal-browser", "accept-language": "fr-CA" },
    });
    const absent = new Request(present.url);
    for (const request of [present, absent]) {
      expect(await callApi(request, context, "/api/me")).toEqual({ status: 204, body: null });
    }
    expect(
      calls.map(({ headers }) =>
        ["user-agent", "accept-language", "cookie", "content-type"].map((name) =>
          headers.get(name),
        ),
      ),
    ).toEqual([
      ["portal-browser", "fr-CA", "oauth2_session=abc", null],
      [null, null, null, null],
    ]);
  });

  it("refuses a write from a HEAD loader and passes an ordinary HEAD read", async () => {
    const { context, calls } = routeContext(() => ({ status: 204 }));
    const request = pageRequest("/app", { method: "HEAD" });
    await expect(callApi(request, context, "/api/me", { method: "POST" })).rejects.toThrow(
      "POST /api/me was called while handling a HEAD request.",
    );
    expect(calls).toEqual([]);
    await callApi(request, context, "/api/me");
    expect(calls[0]?.method).toBe("GET");
  });

  it("surfaces a bodyless 401 after session expiry and preserves successful reads in the same state", async () => {
    const contextFor = (status: number) =>
      routeContext(() => ({ status }), { sessionEnded: true }).context;
    await expect(callApi(pageRequest("/app"), contextFor(401), "/api/me")).rejects.toMatchObject({
      init: { status: 401 },
    });
    await expect(callApi(pageRequest("/app"), contextFor(204), "/api/me")).resolves.toEqual({
      status: 204,
      body: null,
    });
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

  it("hands a 429's Retry-After to the answer and the request's state, and to no other status", async () => {
    const limited = routeContext(() => ({
      status: 429,
      body: {},
      headers: { "retry-after": "30" },
    }));
    expect(await callApi(pageRequest("/app"), limited.context, "/api/x")).toEqual({
      status: 429,
      body: {},
      retryAfter: "30",
    });
    expect(limited.context.get(requestContext).retryAfter).toBe("30");
    const ok = routeContext(() => ({ status: 200, body: {}, headers: { "retry-after": "30" } }));
    expect(await callApi(pageRequest("/app"), ok.context, "/api/x")).toEqual({
      status: 200,
      body: {},
    });
    expect(ok.context.get(requestContext).retryAfter).toBeUndefined();
  });

  it("records no Retry-After from an error answer that is not a 429", async () => {
    const down = routeContext(() => ({ status: 503, body: {}, headers: { "retry-after": "30" } }));
    expect(await callApi(pageRequest("/app"), down.context, "/api/x")).toEqual({
      status: 503,
      body: {},
    });
    expect(down.context.get(requestContext).retryAfter).toBeUndefined();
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

describe("expectOk on a 429", () => {
  it("throws the API's Retry-After as the error's data, for the boundary to say when to retry", () => {
    expect(() =>
      expectOk(pageRequest("/app"), { status: 429, body: null, retryAfter: "30" }),
    ).toThrow(
      expect.objectContaining({
        data: { retryAfter: "30" },
        init: expect.objectContaining({ status: 429 }),
      }),
    );
    expect(() => expectOk(pageRequest("/app"), { status: 429, body: null })).toThrow(
      expect.objectContaining({ data: null }),
    );
  });
});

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

describe("signInRedirect", () => {
  it("keeps the page and its query as the place to come back to", () => {
    expect(
      signInRedirect(pageRequest("/invitation?organization-invite=x")).headers.get("location"),
    ).toBe(`/auth/login?return_to=${encodeURIComponent("/invitation?organization-invite=x")}`);
  });
});

it("accepts exactly 2xx responses as successes", () => {
  for (const status of [200, 299])
    expect(expectOk(pageRequest("/"), { status, body: "ok" })).toBe("ok");
  for (const status of [199, 300])
    expect(() => expectOk(pageRequest("/"), { status, body: null })).toThrow(
      expect.objectContaining({ init: expect.objectContaining({ status }) }),
    );
});
