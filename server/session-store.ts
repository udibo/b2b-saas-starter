/**
 * The sign-in session store, on this app's own `sessions` table: a session
 * outlives a restart, every instance on the database honours the same cookie,
 * and signing out ends it on the server rather than only in the browser.
 *
 * - The cookie value is a 256-bit random secret only the browser holds; the row
 *   is keyed by its SHA-256, so a copy of the table cannot become a cookie.
 * - The session (tokens, claims, timestamps) is one AES-256-GCM ciphertext
 *   under a key derived from the first `SESSION_SECRET` entry, with a fresh
 *   nonce per write and the row id as associated data, so a ciphertext moved
 *   to another row does not open.
 * - Every write seals under the first secret and reads try each in order:
 *   deploy `new,old`, then drop `old` once the session lifetime has passed.
 * - A session stops reading `maxAgeMs` after the `createdAt` sealed inside it.
 *   `expiresAt` is that instant in the clear, for filtering and purging, but
 *   the sealed value decides.
 * - A token refresh runs under a Postgres advisory lock on the row's id
 *   (`withRefreshLock`), so when several instances refresh one session at
 *   once only one spends its refresh token and the others use the result.
 *   The refresh writes the session through the transaction that holds the
 *   lock, so a refresh whose lock Postgres released with its connection can
 *   no longer write.
 *
 * @module
 */

import { setTimeout as delay } from "node:timers/promises";

import { and, eq, gt, lte, sql } from "drizzle-orm";

import {
  base64urlDecode,
  base64urlEncode,
  deriveSealKey,
  randomToken,
  sha256Hash,
} from "@udibo/oauth2/crypto";
import {
  DEFAULT_SESSION_MAX_AGE_MS,
  restoreSessionData,
  storedSessionData,
} from "@udibo/oauth2/hono/bff";
import type {
  BoundedSessionStore,
  RefreshLease,
  RefreshLockStore,
  SessionData,
  SessionStore,
  StoredSessionData,
} from "@udibo/oauth2/hono/bff";
import { InvalidGrantError } from "@udibo/oauth2/server";

import { MIN_SESSION_SECRET_BYTES } from "./config.ts";
import type { Database } from "./db/client.ts";
import { sessions } from "./db/schema.ts";

const SEAL_LABEL = "session-store:session-data:v1";
const REFRESH_LOCK_LABEL = "session-store:refresh";
const NONCE_BYTES = 12;

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class RefreshSlots {
  readonly #limit: number;
  #held = 0;
  readonly #waiting = new Set<() => void>();

  constructor(limit: number) {
    this.#limit = limit;
  }

  async take(waitMs: number): Promise<void> {
    if (this.#held < this.#limit) {
      this.#held++;
      return;
    }
    const turn = Promise.withResolvers<void>();
    this.#waiting.add(turn.resolve);
    const timeout = new AbortController();
    try {
      const outcome = await Promise.race([
        turn.promise.then(() => "turn" as const),
        delay(waitMs, "timeout" as const, { signal: timeout.signal }),
      ]);
      if (outcome === "timeout" && this.#waiting.delete(turn.resolve)) {
        throw new Error(`No refresh slot came free within ${waitMs} ms.`);
      }
    } finally {
      timeout.abort();
    }
  }

  give(): void {
    const [next] = this.#waiting;
    if (next) {
      this.#waiting.delete(next);
      next();
    } else {
      this.#held--;
    }
  }
}

const refreshSlotsByPool = new WeakMap<object, RefreshSlots>();

function refreshSlotsFor(db: Database): RefreshSlots {
  const pool = db.$client;
  const poolMax = pool.options.max ?? 10;
  if (poolMax < 2) {
    throw new Error(`A session store needs a pool of at least 2 connections, got ${poolMax}.`);
  }
  let slots = refreshSlotsByPool.get(pool);
  if (!slots) {
    slots = new RefreshSlots(Math.floor(poolMax / 2));
    refreshSlotsByPool.set(pool, slots);
  }
  return slots;
}

function isStoredSessionData(value: unknown): value is StoredSessionData {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "createdAt") === "number" &&
    typeof Reflect.get(value, "tokens") === "object"
  );
}

/** Options for {@linkcode DatabaseSessionStore}. */
export interface DatabaseSessionStoreOptions {
  db: Database;
  /** The secrets sessions are sealed under: the first seals, each is tried on read. */
  secrets: readonly string[];
  /** How long a session lives from its creation; defaults to 14 days, `HonoBff`'s own default. */
  maxAgeMs?: number;
  /**
   * How long a refresh waits for another instance's refresh of the same
   * session before giving up; defaults to 5 seconds. `HonoBff` answers that
   * request with a 502 and keeps the session, so the next request retries.
   */
  refreshLockWaitMs?: number;
}

/**
 * A `SessionStore` for `HonoBff` over the `sessions` table.
 *
 * @throws Error from the constructor when no secret is given, one is shorter
 * than 32 bytes, `maxAgeMs` is not a positive number, `refreshLockWaitMs`
 * is not a positive integer, or the pool allows fewer than 2 connections
 */
export class DatabaseSessionStore implements SessionStore, BoundedSessionStore, RefreshLockStore {
  readonly #db: Database;
  readonly #secrets: readonly string[];
  readonly #keys: (Promise<CryptoKey> | undefined)[];
  readonly #maxAgeMs: number;
  readonly #refreshLockWaitMs: number;
  readonly #refreshSlots: RefreshSlots;

  constructor(options: DatabaseSessionStoreOptions) {
    if (options.secrets.length === 0) throw new Error("A session store needs a secret.");
    for (const secret of options.secrets) {
      if (encoder.encode(secret).byteLength < MIN_SESSION_SECRET_BYTES) {
        throw new Error(`Each session secret needs at least ${MIN_SESSION_SECRET_BYTES} bytes.`);
      }
    }
    const maxAgeMs = options.maxAgeMs ?? DEFAULT_SESSION_MAX_AGE_MS;
    if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
      throw new Error(`maxAgeMs must be a positive number of milliseconds, got ${maxAgeMs}.`);
    }
    const refreshLockWaitMs = options.refreshLockWaitMs ?? 5_000;
    if (!Number.isSafeInteger(refreshLockWaitMs) || refreshLockWaitMs <= 0) {
      throw new Error(
        `refreshLockWaitMs must be a positive whole number of milliseconds, got ${refreshLockWaitMs}.`,
      );
    }
    this.#db = options.db;
    this.#secrets = [...options.secrets];
    this.#keys = options.secrets.map(() => undefined);
    this.#maxAgeMs = maxAgeMs;
    this.#refreshLockWaitMs = refreshLockWaitMs;
    this.#refreshSlots = refreshSlotsFor(options.db);
  }

  /** How long a session lives from its creation, in milliseconds. */
  get maxAgeMs(): number {
    return this.#maxAgeMs;
  }

  #key(index: number): Promise<CryptoKey> {
    const secret = this.#secrets[index];
    if (secret === undefined) throw new Error(`No session secret at ${index}.`);
    return (this.#keys[index] ??= deriveSealKey(secret, SEAL_LABEL));
  }

  async #seal(id: string, data: SessionData): Promise<string> {
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(id) },
        await this.#key(0),
        encoder.encode(JSON.stringify(storedSessionData(data))),
      ),
    );
    const packed = new Uint8Array(nonce.length + ciphertext.length);
    packed.set(nonce);
    packed.set(ciphertext, nonce.length);
    return base64urlEncode(packed);
  }

  async #unseal(id: string, sealed: string): Promise<SessionData | null> {
    let packed: Uint8Array;
    try {
      packed = base64urlDecode(sealed);
    } catch {
      return null;
    }
    if (packed.length <= NONCE_BYTES) return null;
    const nonce = packed.slice(0, NONCE_BYTES);
    const ciphertext = packed.slice(NONCE_BYTES);
    for (let index = 0; index < this.#secrets.length; index++) {
      try {
        const plaintext = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(id) },
          await this.#key(index),
          ciphertext,
        );
        const data: unknown = JSON.parse(decoder.decode(plaintext));
        return isStoredSessionData(data) ? restoreSessionData(data) : null;
      } catch {
        continue;
      }
    }
    return null;
  }

  #expiresAt(data: SessionData): number {
    return Math.min(data.createdAt, Date.now()) + this.#maxAgeMs;
  }

  /**
   * Stores the session under a fresh secret and returns that secret as the
   * cookie value, purging expired rows first. A `createdAt` in the future
   * counts as now, so no caller can lengthen the bound.
   */
  async create(data: SessionData): Promise<string> {
    if (!Number.isFinite(data.createdAt)) {
      throw new Error("A session needs a finite createdAt to expire from.");
    }
    const secret = randomToken();
    const id = await sha256Hash(secret);
    await this.#db.delete(sessions).where(lte(sessions.expiresAt, new Date()));
    await this.#db.insert(sessions).values({
      id,
      data: await this.#seal(id, data),
      expiresAt: new Date(this.#expiresAt(data)),
    });
    return secret;
  }

  /** The live session behind the cookie value, or `null`. */
  async read(cookieValue: string): Promise<SessionData | null> {
    const id = await sha256Hash(cookieValue);
    const [row] = await this.#db
      .select({ data: sessions.data })
      .from(sessions)
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (!row) return null;
    const data = await this.#unseal(id, row.data);
    if (!data || !Number.isFinite(data.createdAt)) return null;
    return this.#expiresAt(data) > Date.now() ? data : null;
  }

  /**
   * Replaces the live session behind the cookie value, which stays the same.
   * `expiresAt` never moves.
   *
   * @throws InvalidGrantError when no live session matches, leaving nothing written
   */
  async update(cookieValue: string, data: SessionData): Promise<string> {
    if ((await this.read(cookieValue)) === null) {
      throw new InvalidGrantError("session is no longer active");
    }
    const id = await sha256Hash(cookieValue);
    const rows = await this.#db
      .update(sessions)
      .set({ data: await this.#seal(id, data) })
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
      .returning({ id: sessions.id });
    if (rows.length === 0) throw new InvalidGrantError("session is no longer active");
    return cookieValue;
  }

  /**
   * Runs `refresh` while no other instance on this database refreshes the same
   * session; `HonoBff` calls it around every token refresh.
   *
   * The lock is a Postgres advisory lock on the row's id (never the cookie
   * value), held by a transaction on one pooled connection for the whole
   * refresh and released when `refresh` settles. `refresh` reads the session
   * on other connections, which the lock does not block, and writes it through
   * the lease below. At most half the pool's connections hold refresh locks at
   * once, so `refresh` always has a connection to read with. Waiting longer than `refreshLockWaitMs` for a lock or
   * a free half of the pool rejects without running `refresh`.
   *
   * `refresh` gets a `RefreshLease` that writes and destroys the session in
   * the lock's own transaction, so its changes commit as the lock is released
   * and the next holder reads them. If Postgres ends that connection, the lock
   * goes with it and the lease can no longer write. Once `refresh` settles the
   * lease refuses: `update` throws `InvalidGrantError` and `destroy` resolves
   * `false`.
   */
  async withRefreshLock<T>(
    cookieValue: string,
    refresh: (lease?: RefreshLease) => Promise<T>,
  ): Promise<T> {
    const id = await sha256Hash(cookieValue);
    const key = `${REFRESH_LOCK_LABEL}:${id}`;
    const deadline = Date.now() + this.#refreshLockWaitMs;
    await this.#refreshSlots.take(this.#refreshLockWaitMs);
    try {
      const lockWaitMs = Math.max(1, deadline - Date.now());
      return await this.#db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('lock_timeout', ${`${lockWaitMs}ms`}, true)`);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
        const held = new AbortController();
        try {
          return await refresh(this.#lease(tx, cookieValue, id, held.signal));
        } finally {
          held.abort();
        }
      });
    } finally {
      this.#refreshSlots.give();
    }
  }

  #lease(tx: Transaction, cookieValue: string, id: string, held: AbortSignal): RefreshLease {
    return {
      update: async (data) => {
        if (held.aborted || (await this.#lockLive(tx, id)) === null) {
          throw new InvalidGrantError("session is no longer active");
        }
        await tx
          .update(sessions)
          .set({ data: await this.#seal(id, data) })
          .where(eq(sessions.id, id));
        return cookieValue;
      },
      destroy: async (refreshToken) => {
        if (held.aborted) return false;
        const current = await this.#lockLive(tx, id);
        if (!current?.refreshToken?.equals(refreshToken)) return false;
        await tx.delete(sessions).where(eq(sessions.id, id));
        return true;
      },
    };
  }

  async #lockLive(tx: Transaction, id: string): Promise<SessionData | null> {
    const [row] = await tx
      .select({ data: sessions.data })
      .from(sessions)
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
      .for("update");
    if (!row) return null;
    const data = await this.#unseal(id, row.data);
    if (!data || !Number.isFinite(data.createdAt)) return null;
    return this.#expiresAt(data) > Date.now() ? data : null;
  }

  /** Deletes the session, so the cookie value reads as none from then on. */
  async destroy(cookieValue: string): Promise<void> {
    await this.#db.delete(sessions).where(eq(sessions.id, await sha256Hash(cookieValue)));
  }
}
