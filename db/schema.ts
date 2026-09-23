/**
 * This app's own tables — the half Udibo knows nothing about. Replace them with
 * yours; keep the one shape that matters, which is that a row belongs to an
 * **organization id**, because that is the join between your data and the
 * tenant's roles.
 *
 * @module
 */

import { boolean, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One project, owned by exactly one organization. The id is text rather than a
 * UUID column so an id from a URL is always a valid lookup: a malformed UUID
 * would make Postgres raise, and an unknown project must answer 404, not 500.
 */
export const projects = pgTable("projects", {
  id: text().primaryKey(),
  organizationId: text().notNull(),
  name: text().notNull(),
  archived: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (table) => [index().on(table.organizationId)]);

/**
 * The team-activity feed, one row per verified webhook delivery. The delivery
 * id is the primary key, so a retry of one delivery is refused by the database
 * rather than by a check that races.
 */
export const activity = pgTable("activity", {
  deliveryId: text().primaryKey(),
  eventId: text(),
  type: text().notNull(),
  occurredAt: timestamp({ withTimezone: true }).notNull(),
  organizationId: text(),
  actorId: text(),
}, (table) => [index().on(table.organizationId, table.occurredAt)]);
