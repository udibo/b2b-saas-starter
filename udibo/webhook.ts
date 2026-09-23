/**
 * Verifier for webhook deliveries from your Udibo Identity tenant, implemented from the
 * published contract at `/docs/identity/webhooks`. Nothing here is Udibo code —
 * it is the half a consumer owns, and it is the part you must not simplify.
 *
 * The signature is HMAC-SHA256 over `{delivery id}.{timestamp}.{raw body}`,
 * keyed by the 32 bytes your `whsec_` secret encodes, and the header is a
 * space-separated list of `v1,<base64url>` entries.
 *
 * @module
 */

import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";

/** An actor or target on a delivery. Both members are nullable. */
export interface WebhookParty {
  type: string | null;
  id: string | null;
}

/**
 * A delivery's JSON body. `id` is the originating **event** — null on the
 * `webhook.test` send, which is exactly the delivery you use to prove your
 * consumer works, so it is typed nullable on purpose.
 */
export interface WebhookEvent {
  id: string | null;
  type: string;
  occurredAt: string;
  tenantId: string;
  data: { actor: WebhookParty; target: WebhookParty };
}

/** A delivery whose signature verified. */
export interface SignedDelivery {
  /**
   * `udibo-webhook-id` — one delivery. Stable across retries and fresh per
   * replay, so this, never `event.id`, is what you deduplicate on.
   */
  deliveryId: string;
  event: WebhookEvent;
}

/** How far a delivery's timestamp may be from our clock, per the contract. */
const TOLERANCE_SECONDS = 300;

const SECRET_PREFIX = "whsec_";

function keyMaterial(secret: string): Uint8Array {
  const encoded = secret.startsWith(SECRET_PREFIX)
    ? secret.slice(SECRET_PREFIX.length)
    : secret;
  return Uint8Array.from(
    atob(encoded.replace(/-/g, "+").replace(/_/g, "/")),
    (character) => character.charCodeAt(0),
  );
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function matches(header: string, expected: string): boolean {
  const wanted = Buffer.from(expected);
  return header.split(" ").some((entry) => {
    const candidate = Buffer.from(entry);
    return candidate.length === wanted.length &&
      timingSafeEqual(candidate, wanted);
  });
}

/**
 * Reads a delivery and returns it only when its signature verifies over the
 * raw body bytes and its timestamp is inside the replay window. Returns `null`
 * for every refusal — answer those with a 401 and no detail.
 *
 * Consumes `request`'s body, so call it once per request.
 */
export async function readSignedDelivery(
  request: Request,
  secret: string,
): Promise<SignedDelivery | null> {
  const body = await request.text();
  const deliveryId = request.headers.get("udibo-webhook-id");
  const signatureHeader = request.headers.get("udibo-webhook-signature");
  const timestamp = Number(request.headers.get("udibo-webhook-timestamp"));
  if (!deliveryId || !signatureHeader || !Number.isInteger(timestamp)) {
    return null;
  }
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > TOLERANCE_SECONDS) {
    return null;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    keyMaterial(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${deliveryId}.${timestamp}.${body}`),
  );
  if (!matches(signatureHeader, `v1,${base64url(new Uint8Array(signature))}`)) {
    return null;
  }

  try {
    return { deliveryId, event: JSON.parse(body) as WebhookEvent };
  } catch {
    return null;
  }
}
