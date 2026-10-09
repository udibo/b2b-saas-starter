/**
 * Runs a local stand-in tenant and this app against an isolated demo database.
 * Delete this file and demo.test.ts after connecting your own tenant.
 *
 * @module
 */

import { Client } from "pg";
import { getEnv } from "@udibo/juniper/utils/env";
import { createFakeTenant } from "@udibo/oauth2/testing";

import { migrateDatabase } from "./db/migrate.ts";
import { DEMO_ORGANIZATIONS, seedDatabase } from "./db/seed.ts";

const PERSONAS = {
  ada:
    "Owner and Project lead in Acme; member in Initech. Creates and archives only in Acme.",
  grace: "Admin in Acme. Manages the team; cannot create or archive projects.",
  alan: "Member in Acme. Reads projects; cannot create, archive or invite.",
  newbie: "No memberships. Create an organization to get started.",
};

const CONNECT_TIMEOUT_MS = 10_000;

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function prepareDatabase(configured: URL, reset: boolean): Promise<URL> {
  const baseName = decodeURIComponent(configured.pathname.slice(1));
  const name = `${baseName}_demo`;
  if (!baseName || new TextEncoder().encode(name).length > 63) {
    throw new Error(
      "DATABASE_URL must name a database of 1 to 58 UTF-8 bytes, leaving room for the isolated _demo database.",
    );
  }
  const maintenance = new URL(configured);
  maintenance.pathname = "/postgres";
  const admin = new Client({
    connectionString: maintenance.href,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(
      `Cannot reach Postgres at ${configured.host}. Start it with \`docker compose up -d\`, then run the demo again.`,
      { cause: error },
    );
  }
  try {
    if (reset) {
      await admin.query(
        `DROP DATABASE IF EXISTS ${quoteIdentifier(name)} WITH (FORCE)`,
      );
    }
    const existing = await admin.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [name],
    );
    if (existing.rowCount === 0) {
      await admin.query(`CREATE DATABASE ${quoteIdentifier(name)}`);
    }
  } finally {
    await admin.end();
  }
  const url = new URL(configured);
  url.pathname = `/${encodeURIComponent(name)}`;
  await migrateDatabase(url.href);
  await seedDatabase(url.href);
  return url;
}

async function main(): Promise<void> {
  const names = Deno.args.filter((argument) => argument !== "--reset");
  if (names.length > 1 || (names[0] && !Object.hasOwn(PERSONAS, names[0]))) {
    throw new Error("Usage: deno task demo [ada|grace|alan|newbie] [--reset]");
  }
  const persona = names[0] ?? "ada";
  const configured = getEnv("DATABASE_URL");
  if (!configured) throw new Error("DATABASE_URL is not set. See the README.");
  const databaseUrl = await prepareDatabase(
    new URL(configured),
    Deno.args.includes("--reset"),
  );

  const tenantServer = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    (request) => tenant.fetch(request),
  );
  const tenant = await createFakeTenant({
    issuer: `http://127.0.0.1:${tenantServer.addr.port}`,
  });
  let handle = (_request: Request): Response | Promise<Response> =>
    new Response("Starting", { status: 503 });
  const appServer = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    (request) => handle(request),
  );
  const appOrigin = `http://127.0.0.1:${appServer.addr.port}`;
  const clientId = "demo-b2b";
  const clientSecret = crypto.randomUUID();
  await tenant.addClient({
    id: clientId,
    secret: clientSecret,
    redirectUris: [`${appOrigin}/auth/callback`],
  });
  for (const organization of DEMO_ORGANIZATIONS) {
    tenant.addOrganization(organization);
  }
  for (const name of Object.keys(PERSONAS)) {
    await tenant.addUser({
      id: name,
      username: name,
      name: name[0].toUpperCase() + name.slice(1),
      email: `${name}@example.test`,
      permissions: ["projects:read"],
    });
  }
  tenant.addMember("demo-acme", "ada", { roles: ["owner"] });
  const projectLead = tenant.defineOrganizationRole({
    slug: "project-lead",
    name: "Project lead",
    permissions: ["projects:archive", "projects:write"],
  });
  const asAda = await tenant.issueAccessToken({
    clientId,
    userId: "ada",
    organizationId: "demo-acme",
  });
  const granted = await tenant.fetch(
    new Request(
      `${tenant.issuer}/api/organizations/demo-acme/members/ada/roles`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${asAda}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ roleId: projectLead }),
      },
    ),
  );
  await granted.body?.cancel();
  if (granted.status !== 201) {
    throw new Error(
      `Granting the demo's Project lead role answered ${granted.status}.`,
    );
  }
  tenant.addMember("demo-initech", "ada", { roles: ["member"] });
  tenant.addMember("demo-acme", "grace", { roles: ["admin"] });
  tenant.addMember("demo-acme", "alan", { roles: ["member"] });
  tenant.signInAs(
    persona,
    persona === "newbie" ? {} : {
      organizationId: "demo-acme",
    },
  );

  const randomSecret = () =>
    btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
      .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  for (
    const [name, value] of Object.entries({
      APP_ENV: "development",
      APP_ORIGIN: appOrigin,
      UDIBO_ISSUER: tenant.issuer,
      UDIBO_CLIENT_ID: clientId,
      UDIBO_CLIENT_SECRET: clientSecret,
      UDIBO_WEBHOOK_SECRET: `whsec_${randomSecret()}`,
      SESSION_SECRET: randomSecret(),
      DATABASE_URL: databaseUrl.href,
    })
  ) Deno.env.set(name, value);
  const { server } = await import("./main.ts");
  handle = server.fetch;

  console.log([
    "",
    `Open ${appOrigin} and choose Sign in.`,
    `Signed-in persona: ${persona}`,
    `Database: ${decodeURIComponent(databaseUrl.pathname.slice(1))}`,
    "",
    "People:",
    ...Object.entries(PERSONAS).map(([name, summary]) =>
      `  ${name.padEnd(8)} ${summary}`
    ),
    "",
    "Restart with another name to switch person: deno task demo grace",
    "As ada, create and archive a project in Acme, then switch to Initech and try again.",
    "As ada, open Settings, then App access beside a teammate, to grant or revoke Project lead.",
    "The demo tenant does not send email or webhooks. Team activity stays empty.",
    "Use --reset to recreate only the demo database. Identity changes reset on restart.",
    "Ctrl-C stops the demo.",
  ].join("\n"));
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "The demo could not start.",
  );
  Deno.exit(1);
}
