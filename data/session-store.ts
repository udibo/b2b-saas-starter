/**
 * The BFF's session store, on this app's own `sessions` table. A session
 * outlives a restart of the app, every instance sharing the database answers
 * the same cookie, and signing out ends the session on the server rather than
 * only in the browser.
 *
 * What the table holds, and what it does not:
 *
 * - **The cookie value is a 256-bit random secret** the browser alone holds.
 *   The row is keyed by its SHA-256, so a copy of the table cannot be turned
 *   into a working cookie.
 * - **The session data — tokens, claims and timestamps — is one AES-256-GCM
 *   ciphertext** under a key derived (HKDF-SHA-256, a fixed label) from the
 *   first configured secret, with a fresh 96-bit nonce per write and the row
 *   id as associated data, so a ciphertext moved onto another row does not
 *   open. Only `expiresAt` is in the clear, because reads filter on it.
 * - **Rotation:** every write seals under the first secret; reads try each
 *   secret in order. Deploy `[new, old]`, and drop `old` once
 *   {@linkcode DatabaseSessionStoreOptions.maxAgeMs} has passed, by which
 *   time nothing sealed under it is still readable anyway.
 * - **Expiry:** a session stops reading and updating
 *   {@linkcode DatabaseSessionStoreOptions.maxAgeMs} after the `createdAt`
 *   sealed inside it — an absolute bound that an update never rolls forward.
 *   `expiresAt` is the same instant in the clear, so reads can filter on it
 *   and expired rows can be purged (on the next `create`, so the table needs
 *   no scheduled job), but the sealed `createdAt` decides: a row whose
 *   `expiresAt` was raised by hand still stops reading.
 * - **Destroy deletes the row.** An old cookie value then reads as no session,
 *   and an update of it is refused — never recreated.
 *
 * Nothing here is specific to this app's domain: copy the file and the
 * `sessions` table together.
 *
 * @module
 */

import { and, eq, gt, lte } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import {
  base64urlDecode,
  base64urlEncode,
  deriveSealKey,
  randomToken,
  sha256Hash,
} from "@udibo/oauth2/crypto";
import {
  type BoundedSessionStore,
  DEFAULT_SESSION_MAX_AGE_MS,
  type SessionData,
  type SessionStore,
} from "@udibo/oauth2/hono/bff";
import { InvalidGrantError } from "@udibo/oauth2/server";

import { sessions } from "@/db/schema.ts";

/** The fewest bytes a session secret may have; 32 random bytes is the recommendation. */
export const MIN_SESSION_SECRET_BYTES = 32;

const SEAL_LABEL = "session-store:session-data:v1";
const NONCE_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Options for {@linkcode DatabaseSessionStore}. */
export interface DatabaseSessionStoreOptions {
  /** The database holding the `sessions` table. */
  db: NodePgDatabase;
  /**
   * The secrets session data is sealed under, in order: the first seals every
   * write, and each is tried on read. Every entry needs at least
   * {@linkcode MIN_SESSION_SECRET_BYTES} bytes of real entropy.
   */
  secrets: readonly string[];
  /**
   * How long a session lives from its creation, in milliseconds. Defaults to
   * `DEFAULT_SESSION_MAX_AGE_MS` (14 days), which is also `HonoBff`'s default
   * `sessionMaxAgeMs`; set both when changing one.
   */
  maxAgeMs?: number;
}

/**
 * A stateful `SessionStore` for `HonoBff` over the `sessions` table, sealing
 * every session under {@linkcode DatabaseSessionStoreOptions.secrets}.
 *
 * `update` refuses a session that is missing, expired or destroyed with
 * `InvalidGrantError`, in the one statement that would otherwise write it, and
 * likewise one sealed under a secret this store no longer holds.
 *
 * @throws Error from the constructor when no secret is given, or one is
 * shorter than {@linkcode MIN_SESSION_SECRET_BYTES} bytes, or `maxAgeMs` is
 * not a positive number.
 */
export class DatabaseSessionStore implements SessionStore, BoundedSessionStore {
  readonly #db: NodePgDatabase;
  readonly #secrets: readonly string[];
  readonly #keys: Array<Promise<CryptoKey> | undefined>;
  readonly #maxAgeMs: number;

  constructor(options: DatabaseSessionStoreOptions) {
    const secrets = options.secrets;
    if (secrets.length === 0) {
      throw new Error("A session store needs at least one secret.");
    }
    for (const secret of secrets) {
      if (encoder.encode(secret).byteLength < MIN_SESSION_SECRET_BYTES) {
        throw new Error(
          `Each session secret needs at least ${MIN_SESSION_SECRET_BYTES} bytes.`,
        );
      }
    }
    const maxAgeMs = options.maxAgeMs ?? DEFAULT_SESSION_MAX_AGE_MS;
    if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
      throw new Error(
        `maxAgeMs must be a positive number of milliseconds, got ${options.maxAgeMs}.`,
      );
    }
    this.#db = options.db;
    this.#secrets = [...secrets];
    this.#keys = secrets.map(() => undefined);
    this.#maxAgeMs = maxAgeMs;
  }

  /** How long a session lives from its creation, in milliseconds. */
  get maxAgeMs(): number {
    return this.#maxAgeMs;
  }

  #key(index: number): Promise<CryptoKey> {
    return this.#keys[index] ??= deriveSealKey(
      this.#secrets[index],
      SEAL_LABEL,
    );
  }

  async #seal(id: string, data: SessionData): Promise<string> {
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(id) },
        await this.#key(0),
        encoder.encode(JSON.stringify(data)),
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
        return JSON.parse(decoder.decode(plaintext)) as SessionData;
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
   * cookie value. `data.createdAt` must be a finite epoch time: it is what the
   * session's lifetime is measured from, and a value in the future counts as
   * now, so no caller can lengthen the bound.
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

  /**
   * The live session behind the cookie value, or `null` when there is none —
   * including a row whose sealed `createdAt` puts it past the bound, whatever
   * its `expiresAt` column says.
   */
  async read(cookieValue: string): Promise<SessionData | null> {
    const id = await sha256Hash(cookieValue);
    const rows = await this.#db.select({ data: sessions.data }).from(sessions)
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (!rows[0]) return null;
    const data = await this.#unseal(id, rows[0].data);
    if (!data || !Number.isFinite(data.createdAt)) return null;
    return this.#expiresAt(data) > Date.now() ? data : null;
  }

  /**
   * Replaces the live session behind the cookie value; the cookie value stays.
   *
   * @throws InvalidGrantError when no live session matches — missing, expired,
   * destroyed, or sealed under a secret this store no longer holds — leaving
   * nothing written. The read decides the last of those; the `UPDATE` itself
   * refuses the rest, so a session destroyed or expired between the two is
   * refused as well. `expiresAt` is never moved.
   */
  async update(cookieValue: string, data: SessionData): Promise<string> {
    if (await this.read(cookieValue) === null) {
      throw new InvalidGrantError("session is no longer active");
    }
    const id = await sha256Hash(cookieValue);
    const now = new Date();
    const rows = await this.#db.update(sessions)
      .set({ data: await this.#seal(id, data) })
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)))
      .returning({ id: sessions.id });
    if (rows.length === 0) {
      throw new InvalidGrantError("session is no longer active");
    }
    return cookieValue;
  }

  /** Deletes the session, so the cookie value reads as none from then on. */
  async destroy(cookieValue: string): Promise<void> {
    const id = await sha256Hash(cookieValue);
    await this.#db.delete(sessions).where(eq(sessions.id, id));
  }
}
