import { randomBytes } from "node:crypto";

import { Hono } from "hono";
import { afterAll, afterEach, assert, expect, inject, it, vi } from "vitest";

import type * as OAuth2Client from "@udibo/oauth2/client";
import { DirectClient } from "@udibo/oauth2/client";
import { HonoBff } from "@udibo/oauth2/hono/bff";
import { IntrospectionTokenReader } from "@udibo/oauth2/server/resource";

import { connect } from "./db/client.ts";
import { createAuth } from "./oauth2.ts";
import { pendingSignInStorage } from "./pending-sign-ins.ts";

vi.mock("@udibo/oauth2/client", { spy: true });
vi.mock("@udibo/oauth2/hono/bff", { spy: true });
vi.mock("@udibo/oauth2/server/resource", { spy: true });
vi.mock("./pending-sign-ins.ts", { spy: true });

const { Secret } = await vi.importActual<typeof OAuth2Client>("@udibo/oauth2/client");

const db = connect(inject("templateDatabaseUrl"));
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await db.$client.end();
});

function configure(appOrigin = "https://app.example") {
  createAuth(
    {
      appOrigin,
      appEnv: "test",
      issuer: "https://tenant.example",
      clientId: "starter",
      clientSecret: "secret",
      databaseUrl: "postgres://unused",
      webhookSecret: undefined,
      sessionSecrets: [randomBytes(32).toString("base64url")],
      port: 8007,
    },
    db,
  );
}

it.each([
  ["https://app.example", true],
  ["http://localhost:8007", false],
] as const)("configures the organization's sign-in on %s", (origin, secure) => {
  configure(origin);
  expect(vi.mocked(DirectClient).mock.lastCall?.[0]).toMatchObject({
    redirectUri: origin + "/auth/callback",
    issuer: "https://tenant.example",
    clientId: "starter",
    clientSecret: "secret",
  });
  expect(vi.mocked(pendingSignInStorage).mock.lastCall?.[0]).toMatchObject({ secure });
  expect(vi.mocked(HonoBff).mock.lastCall?.[0]).toMatchObject({
    defaultReturnTo: "/app",
    forwardedParams: ["organization", "prompt"],
    scope: "openid profile email",
    cookie: { secure, sameSite: "Lax" },
  });
});

it("offers the organization-switch recovery only for an invalid request", async () => {
  configure();
  const failure = vi.mocked(HonoBff).mock.lastCall?.[0]?.onCallbackError;
  assert(failure);
  const callback = new Hono();
  callback.get("/:error", (c) =>
    failure(c, { error: c.req.param("error"), error_description: "" }),
  );
  const switchError = await callback.request("/invalid_request");
  const signInError = await callback.request("/invalid_grant");
  const interactive = await callback.request("/login_required");
  expect(interactive.headers.get("location")).toBe("/?sign-in=interactive");
  expect([switchError.status, switchError.headers.get("location")]).toEqual([
    302,
    "/?organization-switch=unavailable",
  ]);
  expect([signInError.status, signInError.headers.get("location")]).toEqual([
    302,
    "/?sign-in=failed",
  ]);
});

it("projects only string identity claims and permission names and distinguishes client tokens", async () => {
  configure();
  const options = vi.mocked(IntrospectionTokenReader).mock.lastCall?.[0];
  assert(options?.getUser);
  expect(await options.getClient({ active: true, client_id: "client" })).toEqual({ id: "client" });
  expect(await options.getClient({ active: true })).toEqual({ id: "" });
  expect(await options.getUser({ active: true })).toBeUndefined();
  expect(
    await options.getUser({
      active: true,
      sub: "user",
      username: "Ada",
      permissions: ["read", 7, "write"],
      org_id: "org",
      org_slug: "acme",
    }),
  ).toEqual({
    id: "user",
    username: "Ada",
    permissions: ["read", "write"],
    organizationId: "org",
    organizationSlug: "acme",
  });
  expect(
    await options.getUser({ active: true, sub: "user", org_id: 7, permissions: "read" }),
  ).toEqual({
    id: "user",
    username: undefined,
    permissions: [],
    organizationId: undefined,
    organizationSlug: undefined,
  });
});

it("populates the BFF session with the active organization and uses the profile name when available", async () => {
  configure();
  const resolve = vi.mocked(HonoBff).mock.lastCall?.[0]?.resolveUser;
  assert(resolve);
  const tokens = { accessToken: new Secret("session-token"), tokenType: "Bearer" } as const;
  const answer = (claims: Record<string, unknown>) =>
    vi.stubGlobal("fetch", async () => Response.json(claims));
  answer({
    active: true,
    token_type: "Bearer",
    client_id: "starter",
    sub: "person",
    username: "ada",
    org_id: "org",
  });
  expect(await resolve(tokens, { sub: "person", name: "Ada Lovelace" })).toEqual({
    sub: "person",
    name: "Ada Lovelace",
    organizationId: "org",
  });
  expect(await resolve(tokens, null)).toEqual({
    sub: "person",
    name: "ada",
    organizationId: "org",
  });
  answer({ active: true, token_type: "Bearer", client_id: "starter" });
  expect(await resolve(tokens, null)).toBeNull();
  answer({ active: false });
  expect(await resolve(tokens, null)).toBeNull();
});
