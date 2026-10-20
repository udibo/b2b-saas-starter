/**
 * This app's own tables: the half your identity tenant knows nothing about.
 * Replace `projects` and `activity` with yours, and keep the shape that
 * matters: a row belongs to an organization id, the join between your data and
 * the roles people hold.
 *
 * @module
 */

import { boolean, index, snakeCase, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One project, owned by exactly one organization. The id is text rather than a
 * uuid column, so any id from a URL is a valid lookup: an unknown project
 * answers 404, never a database error.
 */
export const projects = snakeCase.table(
  "projects",
  {
    id: text().primaryKey(),
    organizationId: text().notNull(),
    name: text().notNull(),
    archived: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index().on(table.organizationId)],
);

/**
 * The team activity feed, one row per verified webhook delivery. The delivery
 * id is the primary key, so the database refuses a retried delivery rather
 * than a check that could race.
 */
export const activity = snakeCase.table(
  "activity",
  {
    deliveryId: text().primaryKey(),
    eventId: text(),
    type: text().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    organizationId: text(),
    actorId: text(),
  },
  (table) => [index().on(table.organizationId, table.occurredAt)],
);

/**
 * One signed-in browser session (`server/session-store.ts`). The id is the
 * SHA-256 of the cookie value and `data` is sealed with AES-256-GCM, so a copy
 * of the table yields neither a working cookie nor a token. `expiresAt` is in
 * the clear because reads filter on it.
 */
export const sessions = snakeCase.table(
  "sessions",
  {
    id: text().primaryKey(),
    data: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [index().on(table.expiresAt)],
);
