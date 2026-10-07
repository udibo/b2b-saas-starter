/**
 * The demo's sample projects, which `deno task demo` writes after migrating its
 * own database. Production never runs it: an organization starts with no
 * projects until somebody creates one. Delete it with `demo.ts`.
 *
 * @module
 */

import { drizzle } from "drizzle-orm/node-postgres";

import { projects } from "./schema.ts";

/**
 * The organizations the demo registers in its stand-in tenant. The seed writes
 * its rows under these same ids, so they appear in those organizations.
 */
export const DEMO_ORGANIZATIONS: readonly {
  id: string;
  slug: string;
  name: string;
}[] = [
  { id: "demo-acme", slug: "acme", name: "Acme" },
  { id: "demo-initech", slug: "initech", name: "Initech" },
];

/** Writes the sample projects to the database at `url`, leaving any already there. */
export async function seedDatabase(url: string): Promise<void> {
  const db = drizzle({ connection: url, casing: "snake_case" });
  try {
    await db.insert(projects).values(
      DEMO_ORGANIZATIONS.flatMap((organization) =>
        ["Onboarding", "Roadmap"].map((name) => ({
          id: `${organization.id}-${name.toLowerCase()}`,
          organizationId: organization.id,
          name,
        }))
      ),
    ).onConflictDoNothing();
  } finally {
    await db.$client.end();
  }
}

if (import.meta.main) {
  const url = Deno.env.get("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set. See the README.");
  await seedDatabase(url);
  console.log("Sample projects written.");
}
