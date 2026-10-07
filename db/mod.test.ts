/**
 * The database connection's own contract, run against a throwaway database
 * created on `DATABASE_URL`'s server: a connection Postgres drops while the
 * pool holds it idle is replaced on the next query rather than crashing the
 * process.
 *
 * @module
 */

import { assertEquals } from "@std/assert";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { sql } from "drizzle-orm";
import { Client } from "pg";

import { simulateEnvironment } from "@udibo/juniper/utils/testing";

const databaseName = `b2b_saas_connect_${crypto.randomUUID().slice(0, 8)}`;

function maintenanceUrl(): URL {
  const url = new URL(Deno.env.get("DATABASE_URL")!);
  url.pathname = "/postgres";
  return url;
}

async function onMaintenance<T>(
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString: maintenanceUrl().href });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

const appEnvironment = {
  APP_ORIGIN: "http://127.0.0.1:1",
  UDIBO_ISSUER: "http://127.0.0.1:1",
  UDIBO_CLIENT_ID: "connect-test",
  UDIBO_CLIENT_SECRET: "connect-test-secret",
  UDIBO_WEBHOOK_SECRET: "whsec_Y29ubmVjdC10ZXN0",
  SESSION_SECRET: "connect-test-session-secret-of-32-bytes-or-more",
};

describe("connect", () => {
  const url = maintenanceUrl();
  url.pathname = `/${databaseName}`;

  beforeAll(async () => {
    await onMaintenance((client) =>
      client.query(`CREATE DATABASE "${databaseName}"`)
    );
  });

  afterAll(async () => {
    await onMaintenance((client) =>
      client.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
    );
  });

  it(
    "keeps answering after Postgres terminates an idle pooled connection",
    simulateEnvironment(appEnvironment, async () => {
      const { connect } = await import("./mod.ts");
      const db = connect(url.href);
      try {
        await db.execute(sql`SELECT 1`);
        assertEquals(db.$client.idleCount, 1);
        const removed = new Promise((resolve) =>
          db.$client.once("remove", resolve)
        );
        const terminated = await onMaintenance((client) =>
          client.query(
            "SELECT pg_terminate_backend(pid, 5000) AS gone FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
            [databaseName],
          )
        );
        assertEquals(terminated.rows, [{ gone: true }]);
        await removed;
        assertEquals(db.$client.totalCount, 0);
        const { rows } = await db.execute(sql`SELECT 1 AS answered`);
        assertEquals(rows, [{ answered: 1 }]);
      } finally {
        await db.$client.end();
      }
    }),
  );
});
