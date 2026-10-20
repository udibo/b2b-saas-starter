/**
 * This app's own domain data. Replace it with yours, and keep the one shape
 * worth keeping: a project belongs to an organization id, because that is what
 * an authorization question is asked about.
 *
 * @module
 */

import { randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";

import type { Database } from "../db/client.ts";
import { projects } from "../db/schema.ts";

/** One project, owned by exactly one organization. */
export interface Project {
  id: string;
  name: string;
  organizationId: string;
  archived: boolean;
}

/** The project queries the API runs. */
export interface ProjectStore {
  /** The organization's projects by name. It only reads. */
  forOrganization(organizationId: string): Promise<Project[]>;
  /** Creates a project under a new id in the organization the caller decided from the credential. */
  create(organizationId: string, name: string): Promise<Project>;
  /** The project with this id, or `undefined`. */
  find(projectId: string): Promise<Project | undefined>;
  /** Marks the project archived and returns its new state. */
  archive(projectId: string): Promise<Project | undefined>;
}

function toProject(row: typeof projects.$inferSelect): Project {
  return {
    id: row.id,
    name: row.name,
    organizationId: row.organizationId,
    archived: row.archived,
  };
}

/** The {@linkcode ProjectStore} over `db`'s `projects` table. */
export function projectStore(db: Database): ProjectStore {
  return {
    async forOrganization(organizationId) {
      const rows = await db
        .select()
        .from(projects)
        .where(eq(projects.organizationId, organizationId))
        .orderBy(asc(projects.name), asc(projects.id));
      return rows.map(toProject);
    },
    async create(organizationId, name) {
      const [row] = await db
        .insert(projects)
        .values({ id: randomUUID(), organizationId, name })
        .returning();
      if (!row) throw new Error("The project insert returned no row.");
      return toProject(row);
    },
    async find(projectId) {
      const [row] = await db.select().from(projects).where(eq(projects.id, projectId));
      return row ? toProject(row) : undefined;
    },
    async archive(projectId) {
      const [row] = await db
        .update(projects)
        .set({ archived: true })
        .where(eq(projects.id, projectId))
        .returning();
      return row ? toProject(row) : undefined;
    },
  };
}
