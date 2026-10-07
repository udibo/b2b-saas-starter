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

/**
 * One signed-in browser session, kept by `data/session-store.ts` so a session
 * outlives a restart and every instance on this database answers the same
 * cookie. The id is the SHA-256 of the cookie value, never the value itself,
 * and `data` is the session — its tokens included — sealed with AES-256-GCM
 * under `SESSION_SECRET`, so a copy of this table yields neither a working
 * cookie nor a token. `expiresAt` is the one value in the clear: it is what a
 * read filters on and what the store purges by, while the sealed session's
 * own `createdAt` remains the bound that decides.
 */
export const sessions = pgTable("sessions", {
  id: text().primaryKey(),
  data: text().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
}, (table) => [index().on(table.expiresAt)]);
