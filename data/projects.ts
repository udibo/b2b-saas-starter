/**
 * This app's own domain data — the half Udibo knows nothing about. Replace it
 * with yours.
 *
 * The one shape worth keeping is that a project belongs to an **organization
 * id**, because that is what an authorization question is asked about:
 * `POST /api/check` answers "may this person archive in _that_ organization",
 * and the id is the join between your rows and the tenant's roles.
 *
 * @module
 */

import { eq } from "drizzle-orm";

import { db } from "@/db/mod.ts";
import { projects } from "@/db/schema.ts";

/** One project, owned by exactly one organization. */
export interface Project {
  id: string;
  name: string;
  organizationId: string;
  archived: boolean;
}

const STARTERS = ["Onboarding", "Roadmap"];

function starterSet(organizationId: string): Project[] {
  return STARTERS.map((name) => ({
    id: `${organizationId}-${name.toLowerCase()}`,
    name,
    organizationId,
    archived: false,
  }));
}

function toProject(row: typeof projects.$inferSelect): Project {
  return {
    id: row.id,
    name: row.name,
    organizationId: row.organizationId,
    archived: row.archived,
  };
}

/**
 * The organization's projects, provisioning the starter set the first time the
 * app sees it — a real app does this when it learns an organization exists.
 * Safe under concurrent first requests: the ids are deterministic, so a second
 * insert of the same set is a no-op rather than a duplicate.
 */
export async function projectsFor(organizationId: string): Promise<Project[]> {
  const existing = await db.select().from(projects).where(
    eq(projects.organizationId, organizationId),
  ).orderBy(projects.name);
  if (existing.length > 0) return existing.map(toProject);
  await db.insert(projects).values(starterSet(organizationId))
    .onConflictDoNothing();
  const seeded = await db.select().from(projects).where(
    eq(projects.organizationId, organizationId),
  ).orderBy(projects.name);
  return seeded.map(toProject);
}

/** The project with this id, or `undefined` — never provisions anything. */
export async function findProject(
  projectId: string,
): Promise<Project | undefined> {
  const [row] = await db.select().from(projects).where(
    eq(projects.id, projectId),
  );
  return row ? toProject(row) : undefined;
}

/** Marks a project archived and returns it in its new state. */
export async function archiveProject(project: Project): Promise<Project> {
  const [row] = await db.update(projects).set({ archived: true }).where(
    eq(projects.id, project.id),
  ).returning();
  return toProject(row);
}
