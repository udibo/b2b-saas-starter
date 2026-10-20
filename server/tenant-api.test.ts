import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTenantApi } from "./tenant-api.ts";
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
    await tenant.memberAppRoles(AUTHORIZATION, ORGANIZATION, USER);
    await tenant.grantMemberRole(AUTHORIZATION, ORGANIZATION, USER, ROLE_ID);
    await tenant.revokeMemberRole(AUTHORIZATION, ORGANIZATION, USER, ROLE_ID);
    await tenant.acceptOffer(AUTHORIZATION, OFFER);
    expect(received.map(({ method, target }) => `${method} ${target}`)).toEqual([
      `DELETE ${ORGANIZATION_PATH}/invitations/invitation%2F4%3F`,
      `DELETE ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/admin%2F..%2Fowner`,
      `GET ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/roles`,
      `POST ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/roles`,
      `DELETE ${ORGANIZATION_PATH}/members/user%2F2%3Fb%23c/roles/role%2F3%252F`,
      "POST /api/organizations/offers/offer%2F5%23/accept",
    ]);
  });

  it("sends a granted role's id in the body as it was handed, unencoded", async () => {
    await tenant.grantMemberRole(AUTHORIZATION, ORGANIZATION, USER, ROLE_ID);
    expect(received.map(({ body }) => JSON.parse(body) as unknown)).toEqual([{ roleId: ROLE_ID }]);
  });
});
