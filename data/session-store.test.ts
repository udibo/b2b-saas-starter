/**
 * The session store's own contract, run against a throwaway database created
 * on `DATABASE_URL`'s server: the toolkit's `SessionStore` suite plus the
 * rules the toolkit leaves to a stateful store — a destroyed or expired
 * session is refused rather than revived, the table holds only a hash of the
 * cookie and ciphertext, and a secret rotates without ending sessions.
 *
 * @module
 */

import {
  assert,
  assertEquals,
  assertFalse,
  assertMatch,
  assertNotEquals,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from "@std/assert";
import { delay } from "@std/async";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { eq, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client, type Pool } from "pg";

import { sha256Hash } from "@udibo/oauth2/crypto";
import type { SessionData } from "@udibo/oauth2/hono/bff";
import { runSessionStoreContractTests } from "@udibo/oauth2/hono/bff/testing";
import { InvalidGrantError } from "@udibo/oauth2/server";

import { DatabaseSessionStore } from "./session-store.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { sessions } from "../db/schema.ts";

const databaseName = `b2b_saas_sessions_${crypto.randomUUID().slice(0, 8)}`;
let databaseUrl = "";
let db: NodePgDatabase & { $client: Pool };

/**
 * Runs `during` while another connection holds the session row under an
 * uncommitted `statement`, commits once the store's UPDATE is waiting on that
 * lock, and reports how `during` ended — the only way to reach the refusal
 * inside the UPDATE itself rather than the read before it. The wait is
 * observed from outside the locking transaction, whose own view of
 * `pg_stat_activity` is frozen at its first read.
 */
async function whileRowLocked(
  statement: string,
  params: unknown[],
  during: () => Promise<unknown>,
): Promise<unknown> {
  const locker = new Client({ connectionString: databaseUrl });
  await locker.connect();
  try {
    await locker.query("BEGIN");
    await locker.query(statement, params);
    const outcome = during().then(() => "resolved", (error) => error);
    for (let waited = 0; waited < 10_000; waited += 50) {
      const { rows } = await db.$client.query(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND query ILIKE 'update "sessions"%'`,
      );
      if (rows[0].waiting > 0) break;
      await delay(50);
    }
    await locker.query("COMMIT");
    return await outcome;
  } finally {
    await locker.end();
  }
}

async function onDatabaseServer(statement: string): Promise<void> {
  const maintenance = new URL(Deno.env.get("DATABASE_URL")!);
  maintenance.pathname = "/postgres";
  const client = new Client({ connectionString: maintenance.href });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

function secret(): string {
  return crypto.randomUUID() + crypto.randomUUID();
}

function session(overrides: Partial<SessionData> = {}): SessionData {
  const now = Date.now();
  return {
    tokens: {
      accessToken: `access-${crypto.randomUUID()}`,
      accessTokenExpiresAt: now + 60_000,
      tokenType: "Bearer",
      scope: "openid",
    },
    refreshToken: `refresh-${crypto.randomUUID()}`,
    user: { sub: "ada", username: "ada" },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function rowFor(cookieValue: string) {
  const rows = await db.select().from(sessions).where(
    eq(sessions.id, await sha256Hash(cookieValue)),
  );
  return rows[0];
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

describe("the session store", () => {
  const secrets = [secret()];
  let store: DatabaseSessionStore;

  beforeAll(async () => {
    const url = new URL(Deno.env.get("DATABASE_URL")!);
    await onDatabaseServer(`CREATE DATABASE "${databaseName}"`);
    url.pathname = `/${databaseName}`;
    databaseUrl = url.href;
    await migrateDatabase(url.href);
    db = drizzle({ connection: url.href, casing: "snake_case" });
    store = new DatabaseSessionStore({ db, secrets });
  });

  afterAll(async () => {
    await db?.$client.end();
    await onDatabaseServer(
      `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
    );
  });

  runSessionStoreContractTests({
    describeName: "honours the toolkit's SessionStore contract",
    makeStore: () => new DatabaseSessionStore({ db, secrets }),
    makeBoundedStore: (maxAgeMs) =>
      new DatabaseSessionStore({ db, secrets, maxAgeMs }),
  });

  it("refuses to update a destroyed session, and does not recreate it", async () => {
    const cookie = await store.create(session());
    await store.destroy(cookie);
    await assertRejects(
      () => store.update(cookie, session()),
      InvalidGrantError,
      "session is no longer active",
    );
    assertStrictEquals(await store.read(cookie), null);
    assertStrictEquals(await rowFor(cookie), undefined);
  });

  it("refuses an update that lost a race with a sign-out, in the UPDATE itself", async () => {
    const cookie = await store.create(session());
    const id = await sha256Hash(cookie);
    const outcome = await whileRowLocked(
      "DELETE FROM sessions WHERE id = $1",
      [id],
      () => store.update(cookie, session()),
    );
    assert(
      outcome instanceof InvalidGrantError,
      `the update must be refused once the sign-out commits, got ${outcome}`,
    );
    assertStrictEquals(await rowFor(cookie), undefined, "nothing recreated");
  });

  it("refuses an update that lost a race with an expiry of the row, in the UPDATE itself", async () => {
    const cookie = await store.create(session());
    const id = await sha256Hash(cookie);
    const outcome = await whileRowLocked(
      "UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = $1",
      [id],
      () => store.update(cookie, session()),
    );
    assert(
      outcome instanceof InvalidGrantError,
      `the update must be refused once the expiry commits, got ${outcome}`,
    );
    assertStrictEquals(await store.read(cookie), null);
  });

  it("never moves expires_at on an update, so the bound is absolute", async () => {
    const cookie = await store.create(session());
    const before = (await rowFor(cookie))!.expiresAt.getTime();
    await delay(20);
    await store.update(cookie, session());
    assertEquals((await rowFor(cookie))!.expiresAt.getTime(), before);
  });

  it("caps the bound at maxAgeMs from now when a session claims a future createdAt", async () => {
    const before = Date.now();
    const cookie = await store.create(
      session({ createdAt: before + 24 * 60 * 60 * 1000 }),
    );
    const expiresAt = (await rowFor(cookie))!.expiresAt.getTime();
    assert(
      expiresAt <= Date.now() + store.maxAgeMs,
      "a future createdAt must not push expires_at past now + maxAgeMs",
    );
    assert(expiresAt >= before + store.maxAgeMs);
  });

  it("stops reading a session whose sealed createdAt is past the bound, whatever expires_at says", async () => {
    const stale = session({ createdAt: Date.now() - store.maxAgeMs - 60_000 });
    const cookie = await store.create(stale);
    const id = await sha256Hash(cookie);
    await db.update(sessions)
      .set({ expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) })
      .where(eq(sessions.id, id));
    assertStrictEquals(await store.read(cookie), null);
    await assertRejects(
      () => store.update(cookie, session()),
      InvalidGrantError,
    );
  });

  it("refuses to update a session that never existed", async () => {
    await assertRejects(
      () => store.update("no-such-session", session()),
      InvalidGrantError,
    );
    assertStrictEquals(await rowFor("no-such-session"), undefined);
  });

  it("stops reading, refuses updating and purges a session past its bound", async () => {
    const bounded = new DatabaseSessionStore({ db, secrets, maxAgeMs: 1000 });
    const cookie = await bounded.create(session());
    assert(await bounded.read(cookie) !== null);
    await delay(1500);
    assertStrictEquals(await bounded.read(cookie), null);
    await assertRejects(
      () => bounded.update(cookie, session()),
      InvalidGrantError,
    );
    assert(await rowFor(cookie) !== undefined, "an expired row is ignored");
    await bounded.create(session());
    assertStrictEquals(
      await rowFor(cookie),
      undefined,
      "the next sign-in purges every expired row",
    );
  });

  it("keys the row by a hash of the cookie value and stores only ciphertext", async () => {
    const data = session();
    const cookie = await store.create(data);
    const row = await rowFor(cookie);
    assert(row, "the row is found by sha256(cookie value)");
    assertNotEquals(row.id, cookie);
    assertMatch(row.data, BASE64URL);
    const stored = JSON.stringify(row);
    for (
      const secretValue of [
        cookie,
        data.tokens.accessToken,
        data.refreshToken!,
        "accessToken",
        "refreshToken",
        '"sub"',
      ]
    ) {
      assertFalse(stored.includes(secretValue), `row holds ${secretValue}`);
    }
    assertEquals(await store.read(cookie), data);
  });

  it("seals each write under a fresh nonce", async () => {
    const data = session();
    const cookie = await store.create(data);
    const before = (await rowFor(cookie))!.data;
    await store.update(cookie, data);
    const after = (await rowFor(cookie))!.data;
    assertNotEquals(before, after);
    assertEquals(await store.read(cookie), data);
  });

  it("binds the ciphertext to its row, so sealed data moved onto another session does not open", async () => {
    const first = await store.create(session());
    const second = await store.create(session());
    const [firstRow, secondRow] = [await rowFor(first), await rowFor(second)];
    await db.update(sessions).set({ data: secondRow!.data }).where(
      eq(sessions.id, firstRow!.id),
    );
    assertStrictEquals(await store.read(first), null);
  });

  it("reads a session sealed under a previous secret after a rotation, and seals new writes under the new one", async () => {
    const previous = secret();
    const current = secret();
    const under = (list: string[]) =>
      new DatabaseSessionStore({ db, secrets: list });
    const old = session();
    const oldCookie = await under([previous]).create(old);

    const rotated = under([current, previous]);
    assertEquals(await rotated.read(oldCookie), old);
    const fresh = session();
    const freshCookie = await rotated.create(fresh);

    const retired = under([current]);
    assertEquals(await retired.read(freshCookie), fresh);
    assertStrictEquals(
      await retired.read(oldCookie),
      null,
      "the old secret is gone, so a session still sealed under it is unreadable",
    );

    const resealed = session();
    await rotated.update(oldCookie, resealed);
    assertEquals(
      await retired.read(oldCookie),
      resealed,
      "an update during the rotation re-seals under the new secret",
    );
  });

  it("does not resolve a session under a secret it was not sealed with", async () => {
    const cookie = await store.create(session());
    const other = new DatabaseSessionStore({ db, secrets: [secret()] });
    assertStrictEquals(await other.read(cookie), null);
    await assertRejects(
      () => other.update(cookie, session()),
      InvalidGrantError,
    );
    assert(await store.read(cookie) !== null, "the update wrote nothing");
    const rows = await db.select({ count: sql<number>`count(*)::int` }).from(
      sessions,
    ).where(eq(sessions.id, await sha256Hash(cookie)));
    assertEquals(rows[0].count, 1);
  });

  it("refuses an empty secret list and a secret shorter than 32 bytes", () => {
    assertThrows(
      () => new DatabaseSessionStore({ db, secrets: [] }),
      Error,
      "at least one secret",
    );
    assertThrows(
      () => new DatabaseSessionStore({ db, secrets: [secret(), "short"] }),
      Error,
      "at least 32 bytes",
    );
    assertThrows(
      () => new DatabaseSessionStore({ db, secrets: ["x".repeat(31)] }),
      Error,
      "at least 32 bytes",
    );
    new DatabaseSessionStore({ db, secrets: ["x".repeat(32)] });
  });
});
