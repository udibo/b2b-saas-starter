import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, inject, it } from "vitest";

import { connect } from "../db/client.ts";
import { projectStore } from "./projects.ts";

const db = connect(inject("templateDatabaseUrl"));
const projects = projectStore(db);

afterAll(async () => {
  await db.$client.end();
});

describe("projectStore", () => {
  it("lists one organization's projects by name and nothing of another's", async () => {
    const acme = randomUUID();
    const other = randomUUID();
    const roadmap = await projects.create(acme, "Roadmap");
    const onboarding = await projects.create(acme, "Onboarding");
    await projects.create(other, "Elsewhere");
    expect(await projects.forOrganization(acme)).toEqual([onboarding, roadmap]);
  });

  it("creates under a fresh id, unarchived, in the organization it is given", async () => {
    const organizationId = randomUUID();
    const created = await projects.create(organizationId, "Launch");
    expect(created).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: "Launch",
      organizationId,
      archived: false,
    });
    expect(await projects.find(created.id)).toEqual(created);
  });

  it("finds nothing for an unknown or malformed id, rather than failing", async () => {
    expect(await projects.find(randomUUID())).toBeUndefined();
    expect(await projects.find("../not-a-uuid'")).toBeUndefined();
  });

  it("archives exactly the project it names", async () => {
    const organizationId = randomUUID();
    const one = await projects.create(organizationId, "One");
    const two = await projects.create(organizationId, "Two");
    expect(await projects.archive(one.id)).toEqual({ ...one, archived: true });
    expect(await projects.find(two.id)).toEqual(two);
    expect(await projects.archive(randomUUID())).toBeUndefined();
  });

  it("writes nothing when it lists", async () => {
    const organizationId = randomUUID();
    expect(await projects.forOrganization(organizationId)).toEqual([]);
    expect(await projects.forOrganization(organizationId)).toEqual([]);
  });
});
