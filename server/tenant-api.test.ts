import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TenantApiError, TenantCheckRefusedError, createTenantApi } from "./tenant-api.ts";
import type { TenantApi } from "./tenant-api.ts";

const AUTHORIZATION = "Bearer person-token";
const ORGANIZATION = "org/1?a";
const USER = "user/2?b#c";
const ROLE = "admin/../owner";
const ROLE_ID = "role/3%2F";
const INVITATION = "invitation/4?";
const OFFER = "offer/5#";
const ORGANIZATION_PATH = "/api/organizations/org%2F1%3Fa";

const received: { method: string; target: string; body: string }[] = [];
const tenantHost = createServer((request, response) => {
  let body = "";
  request.setEncoding("utf8");
  request.on("data", (chunk: string) => (body += chunk));
  request.on("end", () => {
    received.push({ method: request.method ?? "", target: request.url ?? "", body });
    if (request.method === "DELETE") {
      response.writeHead(204).end();
    } else {
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    }
  });
});
let tenant: TenantApi;

beforeAll(async () => {
  tenantHost.listen(0, "127.0.0.1");
  await once(tenantHost, "listening");
  const { port } = tenantHost.address() as AddressInfo;
  tenant = createTenantApi(`http://127.0.0.1:${port}`);
});

beforeEach(() => {
  received.length = 0;
});

afterAll(async () => {
  const closed = once(tenantHost, "close");
  tenantHost.close();
  tenantHost.closeAllConnections();
  await closed;
});

describe("createTenantApi", () => {
  it("sends every id and role it is handed as one path segment, so a crafted value cannot reach another path", async () => {
    await tenant.withdrawInvitation(AUTHORIZATION, ORGANIZATION, INVITATION);
    await tenant.revokeMembership(AUTHORIZATION, ORGANIZATION, USER, ROLE);
    await tenant.withdrawOffer(AUTHORIZATION, ORGANIZATION, USER, ROLE);
    await tenant.memberAppRoles(AUTHORIZATION, ORGANIZATION, USER);
    await tenant.grantMemberRole(AUTHORIZATION, ORGANIZATION, USER, ROLE_ID);
    await tenant.revokeMemberRole(AUTHORIZATION, ORGANIZATION, USER, ROLE_ID);
    await tenant.acceptOffer(AUTHORIZATION, OFFER);
    expect(received.map(({ method, target }) => `${method} ${target}`)).toEqual([
      `DELETE ${ORGANIZATION_PATH}/invitations/invitation%2F4%3F`,
      `DELETE ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/admin%2F..%2Fowner`,
      `DELETE ${ORGANIZATION_PATH}/offers/user%2F2%3Fb%23c/admin%2F..%2Fowner`,
      `GET ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/roles`,
      `POST ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/roles`,
      `DELETE ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/roles/role%2F3%252F`,
      "POST /api/organizations/offers/offer%2F5%23/accept",
    ]);
  });

  it("asks for the roles conferring the keys it is handed, each one its own encoded permission parameter", async () => {
    await tenant.memberRoleOptions(AUTHORIZATION, ORGANIZATION, ["projects:read", "a&b=c"]);
    expect(received.map(({ method, target }) => `${method} ${target}`)).toEqual([
      `GET ${ORGANIZATION_PATH}/member-roles?permission=projects%3Aread&permission=a%26b%3Dc`,
    ]);
  });

  it("asks for every role, with no empty permission parameter, when it is handed no keys", async () => {
    await tenant.memberRoleOptions(AUTHORIZATION, ORGANIZATION, []);
    expect(received.map(({ method, target }) => `${method} ${target}`)).toEqual([
      `GET ${ORGANIZATION_PATH}/member-roles`,
    ]);
  });

  it("sends a granted role's id in the body as it was handed, unencoded", async () => {
    await tenant.grantMemberRole(AUTHORIZATION, ORGANIZATION, USER, ROLE_ID);
    expect(received.map(({ body }) => JSON.parse(body) as unknown)).toEqual([{ roleId: ROLE_ID }]);
  });
});

describe("createTenantApi check", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("releases a successful deletion response and returns the documented empty result", async () => {
    const cancel = vi.fn<() => void>();
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ cancel })));
    const result = await createTenantApi("https://tenant.example").deleteOrganization(
      AUTHORIZATION,
      "org",
    );
    expect(result).toStrictEqual({ ok: true, value: undefined });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("identifies the original member-list path in an upstream error when no query is needed", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    await expect(
      createTenantApi("https://tenant.example").members(AUTHORIZATION, "org"),
    ).rejects.toThrow("GET /api/organizations/org/members answered 503");
  });

  it("checks permissions without adding a resource when none was named", async () => {
    const seen: Request[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Request(input, init));
      return Response.json({ results: { "projects:read": true } });
    });
    const access = await createTenantApi("https://tenant.example").check(AUTHORIZATION, [
      "projects:read",
    ]);
    expect(access).toEqual({ "projects:read": true });
    const req = seen[0];
    expect(req?.url).toBe("https://tenant.example/api/check");
    expect(await req?.json()).toEqual({ permissions: ["projects:read"] });
  });

  it.each([
    ["60", "60"],
    ["2592000", "2592000"],
    [null, undefined],
    ["Wed, 21 Oct 2026 07:28:00 GMT", undefined],
    ["-5", undefined],
    ["1e3", undefined],
  ])(
    "throws a TenantCheckRefusedError carrying a whole-seconds Retry-After (%s) when the tenant answers 429",
    async (retryAfter, kept) => {
      vi.stubGlobal(
        "fetch",
        async () =>
          new Response(null, {
            status: 429,
            ...(retryAfter === null ? {} : { headers: { "retry-after": retryAfter } }),
          }),
      );
      const refused = await createTenantApi("http://tenant.localhost:1")
        .check(AUTHORIZATION, ["projects:read"])
        .catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(TenantCheckRefusedError);
      expect(refused).toMatchObject({
        name: "TenantCheckRefusedError",
        message: "POST /api/check answered 429",
        retryAfter: kept,
      });
    },
  );

  it("throws a plain TenantApiError for any other refusal of the check", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    const refused = await createTenantApi("http://tenant.localhost:1")
      .check(AUTHORIZATION, ["projects:read"])
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(TenantApiError);
    expect(refused).not.toBeInstanceOf(TenantCheckRefusedError);
    expect(refused).toMatchObject({
      name: "TenantApiError",
      message: "POST /api/check answered 503",
    });
  });
});
