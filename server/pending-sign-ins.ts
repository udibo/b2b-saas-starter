/**
 * Where a sign-in waits between `/auth/login` and the tenant's redirect back
 * to `/auth/callback`: its `state`, PKCE verifier, return path and the
 * `max_age` the callback checks it against, sealed with AES-256-GCM into a
 * cookie the browser carries. The server keeps nothing, so any instance with
 * the same `SESSION_SECRET` completes a sign-in another instance started, a
 * deploy mid sign-in loses none, and no number of
 * anonymous starts grows this process's memory.
 *
 * The cookie is keyed from the first `SESSION_SECRET` entry under a label of
 * its own, so it never shares a key with the sessions sealed under that
 * secret. Only that first entry opens it: a sign-in started before a rotation
 * deploy and finished after it fails and the person signs in again. While
 * instances with different first entries serve at once, as in a rolling
 * deploy, a sign-in that starts on one and finishes on another fails on every
 * retry until every instance has the new order.
 *
 * @module
 */

import { hkdfSync } from "node:crypto";

import { EncryptedCookieAuthRequestStorage } from "@udibo/oauth2/hono/bff";

const KEY_LABEL = "pending-sign-ins:cookie-key:v1";
const KEY_BYTES = 32;

/**
 * How many sign-ins one browser may have pending at once, oldest dropped
 * first. The sign-in routes vouch for only the three most recent in this
 * browser, so a fourth could never complete.
 */
export const MAX_PENDING_SIGN_INS = 3;

/** Options for {@linkcode pendingSignInStorage}. */
export interface PendingSignInOptions {
  /** The `SESSION_SECRET` entries; the first keys the cookie. */
  secrets: readonly string[];
  /** Whether the cookie is `Secure`: true whenever the app is served over https. */
  secure: boolean;
}

/**
 * The pending sign-in store every `HonoBff` in this app shares.
 *
 * @throws Error when no secret is given
 */
export function pendingSignInStorage(
  options: PendingSignInOptions,
): EncryptedCookieAuthRequestStorage {
  const [secret] = options.secrets;
  if (secret === undefined) throw new Error("Pending sign-ins need a SESSION_SECRET entry.");
  const key = Buffer.from(hkdfSync("sha256", secret, new Uint8Array(0), KEY_LABEL, KEY_BYTES));
  return new EncryptedCookieAuthRequestStorage({
    secret: key.toString("base64url"),
    maxPending: MAX_PENDING_SIGN_INS,
    cookie: { secure: options.secure },
  });
}
