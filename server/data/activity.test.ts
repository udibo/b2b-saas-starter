import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, inject, it, vi } from "vitest";

import { connect } from "../db/client.ts";
import type { SignedDelivery } from "../webhook.ts";
import { activityStore, FEED_LIMIT } from "./activity.ts";

const db = connect(inject("templateDatabaseUrl"));
const activity = activityStore(db);

afterAll(async () => {
  await db.$client.end();
});

function delivery(
  organizationId: string | null,
  overrides: { deliveryId?: string; eventId?: string | null; occurredAt?: string } = {},
): SignedDelivery {
  return {
    deliveryId: overrides.deliveryId ?? randomUUID(),
    event: {
      id: overrides.eventId === undefined ? randomUUID() : overrides.eventId,
      type: "admin.organization.update",
      occurredAt: overrides.occurredAt ?? "2026-10-11T12:00:00.000Z",
      tenantId: "tenant",
      data: {
        actor: { type: "user", id: "user-1" },
        target: organizationId
          ? { type: "organization", id: organizationId }
          : { type: "user", id: "user-2" },
      },
    },
  };
}

describe("activityStore", () => {
  it("records a retried delivery once and keeps a replay of the same event", async () => {
    const organizationId = randomUUID();
    const first = delivery(organizationId, { eventId: "evt-same" });
    await activity.record(first);
    await activity.record(first);
    await activity.record({ ...delivery(organizationId, { eventId: "evt-same" }) });
    const feed = await activity.forOrganizations([organizationId]);
    expect(feed.map((entry) => entry.eventId)).toEqual(["evt-same", "evt-same"]);
    expect(new Set(feed.map((entry) => entry.deliveryId)).size).toBe(2);
  });

  it("orders newest first, and deliveries of one instant by delivery id", async () => {
    const organizationId = randomUUID();
    await activity.record(
      delivery(organizationId, {
        deliveryId: `a-${organizationId}`,
        occurredAt: "2026-10-11T10:00:00.000Z",
      }),
    );
    await activity.record(
      delivery(organizationId, {
        deliveryId: `b-${organizationId}`,
        occurredAt: "2026-10-11T11:00:00.000Z",
      }),
    );
    await activity.record(
      delivery(organizationId, {
        deliveryId: `c-${organizationId}`,
        occurredAt: "2026-10-11T11:00:00.000Z",
      }),
    );
    expect(
      (await activity.forOrganizations([organizationId])).map((entry) => entry.deliveryId),
    ).toEqual([`c-${organizationId}`, `b-${organizationId}`, `a-${organizationId}`]);
  });

  it("keeps one organization's activity out of another's feed, and an event about no organization out of every feed", async () => {
    const mine = randomUUID();
    const theirs = randomUUID();
    const recorded = delivery(mine);
    await activity.record(recorded);
    await activity.record(delivery(theirs));
    await activity.record(delivery(null));
    const unrelated = delivery(mine);
    unrelated.event.data.target.type = "user";
    await activity.record(unrelated);
    expect(await activity.forOrganizations([mine])).toEqual([
      {
        deliveryId: recorded.deliveryId,
        eventId: recorded.event.id,
        type: "admin.organization.update",
        occurredAt: "2026-10-11T12:00:00.000Z",
        organizationId: mine,
        actorId: "user-1",
      },
    ]);
  });

  it("can return an empty feed without querying PostgreSQL when the reader has no organizations", async () => {
    using select = vi.spyOn(db, "select");
    expect(await activity.forOrganizations([])).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });

  it(`returns at most ${FEED_LIMIT} entries`, async () => {
    const organizationId = randomUUID();
    for (let index = 0; index <= FEED_LIMIT; index++)
      await activity.record(delivery(organizationId));
    expect(await activity.forOrganizations([organizationId])).toHaveLength(FEED_LIMIT);
  });
});
