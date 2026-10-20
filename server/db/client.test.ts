import type { Pool, PoolClient } from "pg";
import { describe, expect, inject, it, vi } from "vitest";

import { connect } from "./client.ts";

describe("connect", () => {
  it("logs an idle connection Postgres closed and keeps the process alive, so the next query reconnects", async () => {
    const db = connect(inject("templateDatabaseUrl"));
    using write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      db.$client.emit("error", new Error("terminating connection due to administrator command"));
      expect(write).toHaveBeenCalledWith(
        expect.stringContaining("terminating connection due to administrator command"),
      );
      const { rows } = await db.$client.query<{ ok: number }>("select 1 as ok");
      expect(rows).toEqual([{ ok: 1 }]);
    } finally {
      await db.$client.end();
    }
  });

  it("gives up waiting for a connection after connectionTimeoutMs when every one is in use", async () => {
    const db = connect(inject("templateDatabaseUrl"), { connectionTimeoutMs: 200 });
    const held: PoolClient[] = [];
    try {
      await holdEveryConnectionWithoutTheTimeout(db.$client, held);
      const started = performance.now();
      await expect(db.$client.query("select 1")).rejects.toThrow(
        "timeout exceeded when trying to connect",
      );
      expect(
        performance.now() - started,
        "the wait ends nearer connectionTimeoutMs than the 10 second default",
      ).toBeLessThan(5_000);
    } finally {
      for (const client of held) client.release();
      await db.$client.end();
    }
  });

  it("waits at most 10 seconds for a connection by default", async () => {
    const db = connect(inject("templateDatabaseUrl"));
    try {
      expect(db.$client.options.connectionTimeoutMillis).toBe(10_000);
    } finally {
      await db.$client.end();
    }
  });
});

async function holdEveryConnectionWithoutTheTimeout(pool: Pool, held: PoolClient[]): Promise<void> {
  const { connectionTimeoutMillis } = pool.options;
  // pg also bounds opening a connection by connectionTimeoutMillis, which a loaded Postgres can outlast.
  pool.options.connectionTimeoutMillis = 0;
  try {
    while (held.length < (pool.options.max ?? 10)) held.push(await pool.connect());
  } finally {
    pool.options.connectionTimeoutMillis = connectionTimeoutMillis;
  }
}
