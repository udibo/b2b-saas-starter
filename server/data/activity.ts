/**
 * The team activity feed, filled only by verified webhook deliveries from your
 * tenant.
 *
 * @module
 */

import { desc, inArray } from "drizzle-orm";

import type { Database } from "../db/client.ts";
import { activity } from "../db/schema.ts";
import type { SignedDelivery } from "../webhook.ts";

/** One organization event, as this app stores it. */
export interface ActivityEntry {
  deliveryId: string;
  /** The originating event id; `null` on a `webhook.test` delivery. */
  eventId: string | null;
  type: string;
  occurredAt: string;
  organizationId: string | null;
  actorId: string | null;
}

/** The most entries one read returns. */
export const FEED_LIMIT = 100;

/** The activity queries the API and the webhook route run. */
export interface ActivityStore {
  /**
   * Records a delivery once. Deduplication is on the delivery id: a retry
   * carries the same one, while a replay the customer asked for is a new
   * delivery of the same event and is kept.
   */
  record(delivery: SignedDelivery): Promise<void>;
  /**
   * The activity of these organizations, newest first, deliveries of one
   * instant ordered by delivery id so every read agrees. Pass only the
   * organizations the reader belongs to.
   */
  forOrganizations(organizationIds: readonly string[]): Promise<ActivityEntry[]>;
}

/** The {@linkcode ActivityStore} over `db`'s `activity` table. */
export function activityStore(db: Database): ActivityStore {
  return {
    async record({ deliveryId, event }) {
      await db
        .insert(activity)
        .values({
          deliveryId,
          eventId: event.id,
          type: event.type,
          occurredAt: new Date(event.occurredAt),
          organizationId: event.data.target.type === "organization" ? event.data.target.id : null,
          actorId: event.data.actor.id,
        })
        .onConflictDoNothing({ target: activity.deliveryId });
    },
    async forOrganizations(organizationIds) {
      if (organizationIds.length === 0) return [];
      const rows = await db
        .select()
        .from(activity)
        .where(inArray(activity.organizationId, [...organizationIds]))
        .orderBy(desc(activity.occurredAt), desc(activity.deliveryId))
        .limit(FEED_LIMIT);
      return rows.map((row) => ({
        deliveryId: row.deliveryId,
        eventId: row.eventId,
        type: row.type,
        occurredAt: row.occurredAt.toISOString(),
        organizationId: row.organizationId,
        actorId: row.actorId,
      }));
    },
  };
}
