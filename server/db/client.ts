import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";

/** A drizzle client with its connection pool; close it with `$client.end()`. */
export type Database = NodePgDatabase & { $client: Pool };

/** Options for {@linkcode connect}. */
export interface ConnectOptions {
  /**
   * How long a query waits for a free connection before it fails; defaults to
   * 10 seconds. With every connection busy, a request fails after this instead
   * of waiting forever.
   */
  connectionTimeoutMs?: number;
}

/**
 * A drizzle client on the Postgres at `url`. A connection Postgres closes (a
 * restart, a failover, `idle_in_transaction_session_timeout`) never ends the
 * process: one the pool holds idle is replaced by the next query, and one a
 * caller holds between statements fails that caller's next statement.
 */
export function connect(url: string, options: ConnectOptions = {}): Database {
  const db = drizzle({
    connection: {
      connectionString: url,
      connectionTimeoutMillis: options.connectionTimeoutMs ?? 10_000,
    },
  });
  db.$client.on("error", (error) => {
    process.stderr.write(
      `Postgres closed an idle connection; the next query opens a new one. ${error.message}\n`,
    );
  });
  db.$client.on("connect", (client) => {
    client.on("error", failTheNextStatementInstead);
  });
  return db;
}

function failTheNextStatementInstead(): void {}
