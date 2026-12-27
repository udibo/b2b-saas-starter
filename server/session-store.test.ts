import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Hono } from "hono";
import { Client } from "pg";
import { afterAll, assert, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { DirectClient } from "@udibo/oauth2/client";
import { base64urlDecode, deriveSealKey, sha256Hash } from "@udibo/oauth2/crypto";
import { HonoBff, MemoryAuthRequestStorageFactory } from "@udibo/oauth2/hono/bff";
import type { RefreshLease, SessionData, SessionStore } from "@udibo/oauth2/hono/bff";
import { runSessionStoreContractTests } from "@udibo/oauth2/hono/bff/testing";
import { Secret, InvalidGrantError } from "@udibo/oauth2/server";

import { createTestSchema } from "../test/database.ts";
import { connect } from "./db/client.ts";
import type { Database } from "./db/client.ts";
import { sessions } from "./db/schema.ts";
import { DatabaseSessionStore } from "./session-store.ts";

vi.mock("node:timers/promises", { spy: true });

const schema = await createTestSchema(inject("templateDatabaseUrl"));
const db = connect(schema.url);
const secret = (): string => randomBytes(32).toString("base64url");
const SECRET = secret();
const DAY = 24 * 60 * 60 * 1000;

function namedPool(options: { max?: number; connectionTimeoutMillis?: number } = {}): {
  pool: Database;
  name: string;
} {
  const url = new URL(schema.url);
  const name = `session-store-${randomBytes(6).toString("hex")}`;
  url.searchParams.set("application_name", name);
  const pool =
    Object.keys(options).length === 0
      ? connect(url.toString())
      : drizzle({
          connection: { connectionString: url.toString(), ...options },
        });
  return { pool, name };
}

async function endConnections(name: string): Promise<boolean[]> {
  const ended = await db.execute<{ ended: boolean }>(
    sql`select pg_terminate_backend(pid) as ended from pg_stat_activity where application_name = ${name} and state = 'idle in transaction'`,
  );
  return ended.rows.map((row) => row.ended);
}

function session(overrides: Partial<SessionData> = {}): SessionData {
  const now = Date.now();
  return {
    tokens: { accessToken: new Secret("access-token-value"), tokenType: "Bearer" },
    refreshToken: new Secret("refresh-token-value"),
    user: { sub: "user-1" },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

afterAll(async () => {
  await db.$client.end();
  await schema.drop();
});

beforeEach(async () => {
  await db.delete(sessions);
});

runSessionStoreContractTests({
  describeName: "DatabaseSessionStore meets the SessionStore contract",
  makeStore: () => new DatabaseSessionStore({ db, secrets: [SECRET] }),
  makeBoundedStore: (maxAgeMs) => new DatabaseSessionStore({ db, secrets: [SECRET], maxAgeMs }),
});

describe("DatabaseSessionStore", () => {
  it("refuses a 31-byte secret, no secret, a non-positive lifetime, and a pool of one connection", () => {
    expect(() => new DatabaseSessionStore({ db, secrets: ["a".repeat(31)] })).toThrow("32 bytes");
    expect(() => new DatabaseSessionStore({ db, secrets: [] })).toThrow("needs a secret");
    expect(() => new DatabaseSessionStore({ db, secrets: [SECRET], maxAgeMs: 0 })).toThrow(
      "positive",
    );
    expect(new DatabaseSessionStore({ db, secrets: ["a".repeat(32)] }).maxAgeMs).toBe(14 * DAY);
    for (const refreshLockWaitMs of [0, -1, 1.5]) {
      expect(() => new DatabaseSessionStore({ db, secrets: [SECRET], refreshLockWaitMs })).toThrow(
        "refreshLockWaitMs",
      );
    }
    const { pool } = namedPool({ max: 1 });
    expect(() => new DatabaseSessionStore({ db: pool, secrets: [SECRET] })).toThrow(
      "at least 2 connections",
    );
  });

  describe("two instances refreshing one session", () => {
    /** A token endpoint that rotates refresh tokens and counts a rotated one presented again as reuse. */
    class TokenEndpoint {
      exchanges = 0;
      reuses = 0;
      readonly #live = new Set(["refresh-token-value"]);
      readonly #rotated = new Set<string>();

      async answer(request: Request, beforeExchange: () => Promise<unknown>): Promise<Response> {
        const presented = new URLSearchParams(await request.text()).get("refresh_token") ?? "";
        this.exchanges++;
        await beforeExchange();
        if (!this.#live.delete(presented)) {
          if (this.#rotated.has(presented)) this.reuses++;
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        this.#rotated.add(presented);
        const next = `refresh-${this.exchanges}`;
        this.#live.add(next);
        return Response.json({
          access_token: `access-${this.exchanges}`,
          token_type: "Bearer",
          expires_in: 3600,
          refresh_token: next,
        });
      }
    }

    /** Observe the waiting instance's real reads and tell the holder when it requests the lock. */
    class WaitingStore extends DatabaseSessionStore {
      readonly requestingLock = Promise.withResolvers<void>();
      readonly accessTokensRead: (string | undefined)[] = [];

      override async read(cookieValue: string): Promise<SessionData | null> {
        const value = await super.read(cookieValue);
        this.accessTokensRead.push(value?.tokens.accessToken?.expose());
        return value;
      }

      override async withRefreshLock<T>(
        cookieValue: string,
        refresh: (lease?: RefreshLease) => Promise<T>,
      ): Promise<T> {
        this.requestingLock.resolve();
        return await super.withRefreshLock(cookieValue, refresh);
      }
    }

    function instance(
      store: SessionStore,
      endpoint: TokenEndpoint,
      beforeExchange: () => Promise<unknown>,
    ): { app: Hono; cookieName: string } {
      const bff = new HonoBff({
        client: new DirectClient({
          clientId: "app",
          clientSecret: "app-secret",
          redirectUri: "https://app.test/auth/callback",
          endpoints: {
            authorization: "https://tenant.test/authorize",
            token: "https://tenant.test/token",
            jwks: "https://tenant.test/jwks",
          },
          expectedIssuer: "https://tenant.test",
          fetch: (input, init) => endpoint.answer(new Request(input, init), beforeExchange),
        }),
        sessionStore: store,
        authRequestStorage: new MemoryAuthRequestStorageFactory(),
        defaultReturnTo: "/",
        cookie: { secure: false },
        csrf: { enabled: false },
        refreshSkewSeconds: 60,
      });
      const app = new Hono();
      app.use("/api/*", bff.attachToken());
      app.get("/api/token", (c) => c.text(c.req.header("authorization") ?? "none"));
      return { app, cookieName: bff.cookieName };
    }

    it("refreshes once and serves the committed session to the waiting instance", async () => {
      const otherInstanceDb = connect(schema.url);
      try {
        const endpoint = new TokenEndpoint();
        const holderStore = new DatabaseSessionStore({ db, secrets: [SECRET] });
        const waiterStore = new WaitingStore({ db: otherInstanceDb, secrets: [SECRET] });
        const exchanging = Promise.withResolvers<void>();
        const holder = instance(holderStore, endpoint, () => {
          exchanging.resolve();
          return waiterStore.requestingLock.promise;
        });
        const waiter = instance(waiterStore, endpoint, () => Promise.resolve());
        const cookie = await holderStore.create(
          session({
            tokens: {
              accessToken: new Secret("access-0"),
              accessTokenExpiresAt: Date.now() + 1_000,
              tokenType: "Bearer",
            },
          }),
        );
        const headers = { cookie: `${holder.cookieName}=${cookie}` };
        const first = Promise.resolve(holder.app.request("/api/token", { headers }));
        await Promise.race([
          exchanging.promise,
          first.then(() => {
            throw new Error("The first request finished before refreshing the session");
          }),
        ]);
        const second = Promise.resolve(waiter.app.request("/api/token", { headers })).finally(() =>
          waiterStore.requestingLock.resolve(),
        );
        const [held, waited] = await Promise.all([first, second]);
        for (const response of [held, waited]) {
          expect(response.status).toBe(200);
          expect(await response.text()).toBe("Bearer access-1");
        }
        expect(waiterStore.accessTokensRead[0]).toBe("access-0");
        expect(waiterStore.accessTokensRead.at(-1)).toBe("access-1");
        expect(endpoint.exchanges).toBe(1);
        expect(endpoint.reuses).toBe(0);
        const stored = await holderStore.read(cookie);
        expect(stored?.refreshToken?.expose()).toBe("refresh-1");
      } finally {
        await otherInstanceDb.$client.end();
      }
    });
  });

  it("stops waiting for another instance's refresh after refreshLockWaitMs, without running its own", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const impatient = new DatabaseSessionStore({ db, secrets: [SECRET], refreshLockWaitMs: 200 });
    const cookie = await store.create(session());
    const holds = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const holding = store.withRefreshLock(cookie, async () => {
      holds.resolve();
      await release.promise;
    });
    await holds.promise;
    try {
      let ran = false;
      const refused = impatient.withRefreshLock(cookie, () => {
        ran = true;
        return Promise.resolve();
      });
      await expect(refused).rejects.toMatchObject({ cause: { code: "55P03" } });
      expect(ran).toBe(false);
    } finally {
      release.resolve();
      await holding;
    }
  });

  it("refreshes as many sessions at once as the pool has connections, each reading and writing its own", async () => {
    const { pool } = namedPool({ max: 10, connectionTimeoutMillis: 2_000 });
    try {
      const store = new DatabaseSessionStore({ db: pool, secrets: [SECRET] });
      const cookies = await Promise.all(Array.from({ length: 10 }, () => store.create(session())));
      const refreshes = await Promise.allSettled(
        cookies.map((cookie, index) =>
          store.withRefreshLock(cookie, async () => {
            const current = await store.read(cookie);
            if (!current) throw new Error("the session vanished mid-refresh");
            await store.update(cookie, {
              ...current,
              refreshToken: new Secret(`rotated-${index}`),
            });
            return (await store.read(cookie))?.refreshToken?.expose();
          }),
        ),
      );
      expect(
        refreshes.map((refresh) =>
          refresh.status === "fulfilled" ? refresh.value : `failed: ${String(refresh.reason)}`,
        ),
      ).toEqual(cookies.map((_, index) => `rotated-${index}`));
    } finally {
      await pool.$client.end();
    }
  });

  it("stops waiting for a free half of the pool after refreshLockWaitMs, without running its own refresh", async () => {
    const { pool } = namedPool({ max: 2 });
    try {
      const store = new DatabaseSessionStore({ db: pool, secrets: [SECRET] });
      const impatient = new DatabaseSessionStore({
        db: pool,
        secrets: [SECRET],
        refreshLockWaitMs: 200,
      });
      const [held, other] = await Promise.all([store.create(session()), store.create(session())]);
      const holds = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const holding = store.withRefreshLock(held, async () => {
        holds.resolve();
        await release.promise;
      });
      await holds.promise;
      try {
        let ran = false;
        const refused = impatient.withRefreshLock(other, () => {
          ran = true;
          return Promise.resolve();
        });
        await expect(refused).rejects.toThrow("No refresh slot came free within 200 ms");
        expect(ran).toBe(false);
      } finally {
        release.resolve();
        await holding;
      }
      expect(await impatient.withRefreshLock(other, () => Promise.resolve("ran"))).toBe("ran");
    } finally {
      await pool.$client.end();
    }
  });

  it("hands a released slot to the next waiting refresh and cancels its timeout", async () => {
    const { pool } = namedPool({ max: 2 });
    const release = Promise.withResolvers<void>();
    try {
      const store = new DatabaseSessionStore({
        db: pool,
        secrets: [SECRET],
        refreshLockWaitMs: 2000,
      });
      const cookie = await store.create(session());
      const entered = Promise.withResolvers<void>();
      const first = store.withRefreshLock(cookie, () => {
        entered.resolve();
        return release.promise;
      });
      await entered.promise;
      const deadline = Promise.withResolvers<"timeout">();
      vi.mocked(delay).mockClear().mockReturnValueOnce(deadline.promise);
      const second = store.withRefreshLock(cookie, () => Promise.resolve("next"));
      await vi.waitFor(() =>
        expect(delay).toHaveBeenCalledWith(2000, "timeout", expect.anything()),
      );
      const signal = vi.mocked(delay).mock.lastCall?.[2]?.signal;
      release.resolve();
      await first;
      // Let the granted waiter observe its turn before manually expiring the timer.
      await new Promise<void>((resolve) => setImmediate(resolve));
      const timerCancelledOnRelease = signal?.aborted;
      deadline.resolve("timeout");
      expect(await second).toBe("next");
      expect(timerCancelledOnRelease).toBe(true);
    } finally {
      release.resolve();
      await pool.$client.end();
    }
  });

  it("fails the refresh, not the process, when Postgres ends the lock's connection mid-refresh", async () => {
    const { pool, name } = namedPool();
    try {
      const store = new DatabaseSessionStore({ db: pool, secrets: [SECRET] });
      const cookie = await store.create(session());
      const holds = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const refreshing = store.withRefreshLock(cookie, async () => {
        holds.resolve();
        await release.promise;
        return "refreshed";
      });
      await holds.promise;
      expect(await endConnections(name)).toEqual([true]);
      release.resolve();
      await expect(refreshing).rejects.toThrow("Failed query: rollback");
      expect(await store.withRefreshLock(cookie, () => Promise.resolve("again"))).toBe("again");
    } finally {
      await pool.$client.end();
    }
  });

  it("refuses the lease's write once Postgres ends the lock's connection, so a refresh that lost its lock cannot overwrite the session", async () => {
    const { pool, name } = namedPool();
    try {
      const store = new DatabaseSessionStore({ db: pool, secrets: [SECRET] });
      const cookie = await store.create(session());
      const holds = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const refreshing = store.withRefreshLock(cookie, async (lease) => {
        holds.resolve();
        await release.promise;
        assert(lease, "withRefreshLock passes the refresh a lease");
        return await lease.update(
          session({ refreshToken: new Secret("written-after-the-lock-was-lost") }),
        );
      });
      await holds.promise;
      expect(await endConnections(name)).toEqual([true]);
      release.resolve();

      await expect(refreshing).rejects.toThrow("Failed query");
      expect((await store.read(cookie))?.refreshToken?.expose()).toBe("refresh-token-value");
    } finally {
      await pool.$client.end();
    }
  });

  it("leaves no lock_timeout behind on the pool's connections after a refresh", async () => {
    const { pool } = namedPool({ max: 2 });
    try {
      const store = new DatabaseSessionStore({
        db: pool,
        secrets: [SECRET],
        refreshLockWaitMs: 1234,
      });
      const cookie = await store.create(session());
      await store.withRefreshLock(cookie, () => Promise.resolve());
      const clients = await Promise.all([pool.$client.connect(), pool.$client.connect()]);
      try {
        for (const client of clients) {
          const { rows } = await client.query<{ reset: boolean }>(
            "select current_setting('lock_timeout') = reset_val as reset from pg_settings where name = 'lock_timeout'",
          );
          expect(rows).toEqual([{ reset: true }]);
        }
      } finally {
        for (const client of clients) client.release();
      }
    } finally {
      await pool.$client.end();
    }
  });

  it("never sends the cookie value to Postgres, in the lock key or anywhere else", async () => {
    using query = vi.spyOn(Client.prototype, "query");
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    await store.withRefreshLock(cookie, async () => {
      await store.update(cookie, session({ refreshToken: new Secret("rotated") }));
      return await store.read(cookie);
    });
    await store.destroy(cookie);
    expect(query).toHaveBeenCalled();
    expect(JSON.stringify(query.mock.calls)).not.toContain(cookie);
  });

  it("runs on a sessions table no other test file writes to", async () => {
    const shared = connect(inject("templateDatabaseUrl"));
    const foreignId = `foreign-${randomBytes(8).toString("hex")}`;
    try {
      await shared
        .insert(sessions)
        .values({ id: foreignId, data: "sealed", expiresAt: new Date(Date.now() + DAY) });
      expect(await db.select().from(sessions)).toEqual([]);
    } finally {
      await shared.delete(sessions).where(eq(sessions.id, foreignId));
      await shared.$client.end();
    }
  });

  it("keeps the cookie value and the session's tokens out of the table in the clear", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    const rows = await db.select().from(sessions);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.id).toBe(await sha256Hash(cookie));
    const stored = JSON.stringify(row);
    expect(stored).not.toContain(cookie);
    expect(stored).not.toContain("access-token-value");
    expect(stored).not.toContain("refresh-token-value");
  });

  it("keeps persisted sessions readable by other instances using the v1 format", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const data = session();
    const cookie = await store.create(data);
    const [row] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, await sha256Hash(cookie)));
    assert(row);
    const packed = base64urlDecode(row.data);
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: packed.slice(0, 12),
        additionalData: new TextEncoder().encode(row.id),
      },
      await deriveSealKey(SECRET, "session-store:session-data:v1"),
      packed.slice(12),
    );
    expect(JSON.parse(new TextDecoder().decode(plaintext))).toEqual({
      ...data,
      tokens: { ...data.tokens, accessToken: data.tokens.accessToken.expose() },
      refreshToken: data.refreshToken?.expose(),
    });
  });

  it("allows refreshes of two different sessions to proceed independently across instances", async () => {
    const old = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const first = await old.create(session());
    const second = await old.create(session());
    // An instance from the previous deployment uses the published lock namespace.
    const id = await sha256Hash(first);
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`session-store:refresh:${id}`}, 0))`,
      );
      const next = new DatabaseSessionStore({ db, secrets: [SECRET], refreshLockWaitMs: 200 });
      await expect(next.withRefreshLock(first, () => Promise.resolve())).rejects.toMatchObject({
        cause: { code: "55P03" },
      });
      expect(await next.withRefreshLock(second, () => Promise.resolve("refreshed"))).toBe(
        "refreshed",
      );
    });
  });

  it("refuses to update a destroyed session, so a sign-out cannot be undone", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    await store.destroy(cookie);
    await expect(store.update(cookie, session())).rejects.toBeInstanceOf(InvalidGrantError);
    expect(await db.select().from(sessions)).toEqual([]);
  });

  it("never moves expires_at on an update, so the bound is absolute", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    const [before] = await db.select().from(sessions);
    await store.update(cookie, session({ updatedAt: Date.now() + DAY }));
    const [after] = await db.select().from(sessions);
    expect(after?.expiresAt).toEqual(before?.expiresAt);
  });

  it("caps the bound at maxAgeMs from now when a session claims a future createdAt", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET], maxAgeMs: DAY });
    const now = Date.now();
    using _clock = vi.spyOn(Date, "now").mockReturnValue(now);
    await store.create(session({ createdAt: now + 30 * DAY }));
    const [row] = await db.select().from(sessions);
    expect(row?.expiresAt.getTime()).toBe(now + DAY);
  });

  it("expires reads and refresh leases exactly at the sealed lifetime", async () => {
    const now = Date.now();
    using clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const store = new DatabaseSessionStore({ db, secrets: [SECRET], maxAgeMs: DAY });
    const data = session();
    const cookie = await store.create(data);
    await db.update(sessions).set({ expiresAt: new Date(now + 10 * DAY) });
    clock.mockReturnValue(now + DAY - 1);
    expect(await store.read(cookie)).toEqual(data);
    clock.mockReturnValue(now + DAY);
    await store.withRefreshLock(cookie, async (lease) => {
      assert(lease);
      await expect(lease.update(data)).rejects.toThrow("session is no longer active");
      expect(await lease.destroy(new Secret("refresh-token-value"))).toBe(false);
    });
    expect(await store.read(cookie)).toBeNull();
    await expect(store.update(cookie, session())).rejects.toBeInstanceOf(InvalidGrantError);
  });

  it("lets a refresh lease destroy nothing for a session that holds no refresh token", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session({ refreshToken: undefined }));
    await store.withRefreshLock(cookie, async (lease) => {
      assert(lease);
      expect(await lease.destroy(new Secret("refresh-token-value"))).toBe(false);
    });
    expect(await store.read(cookie)).not.toBeNull();
  });

  it("refuses an update that lost a race with an expiry of the row, in the UPDATE itself", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    const expire = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const original = expire.read.bind(expire);
    expire.read = async (value) => {
      const data = await original(value);
      await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
      return data;
    };
    await expect(expire.update(cookie, session())).rejects.toThrow("session is no longer active");
    expect(await store.read(cookie)).toBeNull();
  });

  it("refuses an update that lost a race with a sign-out, in the UPDATE itself", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    const racing = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const original = racing.read.bind(racing);
    racing.read = async (value) => {
      const data = await original(value);
      await store.destroy(cookie);
      return data;
    };
    await expect(racing.update(cookie, session())).rejects.toBeInstanceOf(InvalidGrantError);
    expect(await db.select().from(sessions)).toEqual([]);
  });

  it("reads a cookie that never named a session as none, and refuses to create one by updating it", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const neverIssued = randomBytes(32).toString("base64url");
    expect(await store.read(neverIssued)).toBeNull();
    await expect(store.update(neverIssued, session())).rejects.toThrow(
      "session is no longer active",
    );
    expect(await db.select().from(sessions)).toEqual([]);
  });

  it("seals every write under a fresh nonce, so the same session never repeats a ciphertext", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const data = session();
    const cookie = await store.create(data);
    const [first] = await db.select().from(sessions);
    await store.update(cookie, data);
    const [second] = await db.select().from(sessions);
    expect(second?.data).not.toBe(first?.data);
    expect(second?.data.slice(0, 16)).not.toBe(first?.data.slice(0, 16));
  });

  it("opens nothing sealed under a secret the store does not hold, and refuses to update it", async () => {
    const cookie = await new DatabaseSessionStore({ db, secrets: [SECRET] }).create(session());
    const stranger = new DatabaseSessionStore({ db, secrets: [secret()] });
    expect(await stranger.read(cookie)).toBeNull();
    await expect(stranger.update(cookie, session())).rejects.toBeInstanceOf(InvalidGrantError);
    await stranger.withRefreshLock(cookie, async (lease) => {
      assert(lease);
      await expect(lease.update(session())).rejects.toBeInstanceOf(InvalidGrantError);
      expect(await lease.destroy(new Secret("refresh-token-value"))).toBe(false);
    });
    expect(await new DatabaseSessionStore({ db, secrets: [SECRET] }).read(cookie)).not.toBeNull();
  });

  it("reads a sealed value that is not a session as none", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    const id = await sha256Hash(cookie);
    const { base64urlEncode } = await import("@udibo/oauth2/crypto");
    const key = await deriveSealKey(SECRET, "session-store:session-data:v1");
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: new TextEncoder().encode(id) },
        key,
        new TextEncoder().encode(JSON.stringify({ createdAt: Date.now() })),
      ),
    );
    await db
      .update(sessions)
      .set({ data: base64urlEncode(new Uint8Array([...nonce, ...ciphertext])) });
    expect(await store.read(cookie)).toBeNull();
  });

  it("reads a session sealed under a previous secret after a rotation, and seals new ones under the new one", async () => {
    const previous = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await previous.create(session());
    const next = secret();
    const rotated = new DatabaseSessionStore({ db, secrets: [next, SECRET] });
    expect((await rotated.read(cookie))?.user).toEqual({ sub: "user-1" });
    await rotated.update(cookie, session({ user: { sub: "user-1", name: "Ada" } }));
    expect(await previous.read(cookie)).toBeNull();
    expect((await new DatabaseSessionStore({ db, secrets: [next] }).read(cookie))?.user).toEqual({
      sub: "user-1",
      name: "Ada",
    });
  });

  it("does not open a sealed session moved onto another row", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const first = await store.create(session({ user: { sub: "first" } }));
    const second = await store.create(session({ user: { sub: "second" } }));
    const [moved] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, await sha256Hash(first)));
    await db
      .update(sessions)
      .set({ data: moved?.data ?? "" })
      .where(eq(sessions.id, await sha256Hash(second)));
    expect(await store.read(second)).toBeNull();
    expect((await store.read(first))?.user).toEqual({ sub: "first" });
  });

  it("purges expired rows when a session is created", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    await store.create(session());
    await db.execute(sql`update sessions set expires_at = now() - interval '1 second'`);
    await store.create(session());
    expect(await db.select().from(sessions)).toHaveLength(1);
  });

  it("reads tampered or truncated data as no session", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    const cookie = await store.create(session());
    for (const data of ["", "!!!", "AAAA"]) {
      await db.update(sessions).set({ data });
      expect(await store.read(cookie)).toBeNull();
    }
  });

  it("refuses a session with no finite createdAt", async () => {
    const store = new DatabaseSessionStore({ db, secrets: [SECRET] });
    await expect(store.create(session({ createdAt: Number.NaN }))).rejects.toThrow("finite");
  });
});
