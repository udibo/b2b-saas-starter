/**
 * The team-activity feed the dashboard renders, fed entirely by verified
 * webhook deliveries from your tenant.
 *
 * @module
 */

import { desc, inArray } from "drizzle-orm";

import { db } from "@/db/mod.ts";
import { activity } from "@/db/schema.ts";
import type { SignedDelivery } from "@/udibo/webhook.ts";

/** One organization event, as this app stores it. */
export interface ActivityEntry {
  deliveryId: string;
  /** The originating event id — null on a `webhook.test` delivery. */
  eventId: string | null;
  type: string;
  occurredAt: string;
  /** The organization the event was about, when it was about one. */
  organizationId: string | null;
  actorId: string | null;
}

const FEED_LIMIT = 100;

/**
 * Records a delivery, ignoring one already handled. Deduplication is on the
 * **delivery id**: every retry of one delivery carries the same value, while a
 * replay of the same event is a new delivery the customer asked for — so
 * deduplicating on `event.id` would silently swallow every replay.
 */
export async function recordDelivery(delivery: SignedDelivery): Promise<void> {
  const { event } = delivery;
  await db.insert(activity).values({
    deliveryId: delivery.deliveryId,
    eventId: event.id,
    type: event.type,
    occurredAt: new Date(event.occurredAt),
    organizationId: event.data.target.type === "organization"
      ? event.data.target.id
      : null,
    actorId: event.data.actor.id,
  }).onConflictDoNothing({ target: activity.deliveryId });
}

/**
 * The recorded activity for these organizations, newest first, with deliveries
 * of the same instant ordered by delivery id so every read agrees. Scoped rather
 * than global: the feed holds every organization in the tenant, and a signed-in
 * person may only see the ones they belong to.
 */
export async function activityFor(
  organizationIds: string[],
): Promise<ActivityEntry[]> {
  if (organizationIds.length === 0) return [];
  const rows = await db.select().from(activity).where(
    inArray(activity.organizationId, organizationIds),
  ).orderBy(desc(activity.occurredAt), desc(activity.deliveryId)).limit(
    FEED_LIMIT,
  );
  return rows.map((row) => ({
    deliveryId: row.deliveryId,
    eventId: row.eventId,
    type: row.type,
    occurredAt: row.occurredAt.toISOString(),
    organizationId: row.organizationId,
    actorId: row.actorId,
  }));
}
