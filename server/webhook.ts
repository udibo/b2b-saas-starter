/**
 * The verifier for webhook deliveries from your tenant, written from the
 * published contract (`/docs/identity/webhooks`). It is the half a consumer
 * owns, and the part not to simplify: the signature is HMAC-SHA256 over
 * `{delivery id}.{timestamp}.{raw body}`, keyed by the bytes the `whsec_`
 * secret encodes, and the header is a space-separated list of `v1,<base64url>`
 * entries.
 *
 * @module
 */

import { createHmac, timingSafeEqual } from "node:crypto";

/** An actor or target on a delivery. */
export interface WebhookParty {
  type: string | null;
  id: string | null;
}

/** A delivery's JSON body. `id` is the originating event, `null` on a `webhook.test` send. */
export interface WebhookEvent {
  id: string | null;
  type: string;
  occurredAt: string;
  tenantId: string;
  data: { actor: WebhookParty; target: WebhookParty };
}

/** A delivery whose signature verified. Deduplicate on `deliveryId`, never `event.id`. */
export interface SignedDelivery {
  deliveryId: string;
  event: WebhookEvent;
}

/** How far a delivery's timestamp may be from this server's clock, in seconds. */
export const TOLERANCE_SECONDS = 300;

/** The replay window {@link readSignedDelivery} judges a delivery's timestamp by. */
export interface ReplayWindow {
  /** This server's clock in epoch milliseconds, a finite number. Defaults to `Date.now()`. */
  now?: number;
  /** A finite, non-negative number of seconds. Defaults to {@link TOLERANCE_SECONDS}. */
  toleranceSeconds?: number;
}

const SECRET_PREFIX = "whsec_";
const BASE64URL = /^[A-Za-z0-9_-]*$/;

function keyMaterial(secret: string): Buffer {
  const encoded = secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : secret;
  return BASE64URL.test(encoded) && encoded.length % 4 !== 1
    ? Buffer.from(encoded, "base64url")
    : Buffer.from(secret);
}

function listsSignature(header: string, expected: string): boolean {
  const wanted = Buffer.from(expected);
  return header.split(" ").some((entry) => {
    const candidate = Buffer.from(entry);
    return candidate.length === wanted.length && timingSafeEqual(candidate, wanted);
  });
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

function isParty(value: unknown): value is WebhookParty {
  return typeof value === "object" && value !== null;
}

function isEvent(value: unknown): value is WebhookEvent {
  const occurredAt = field(value, "occurredAt");
  const data = field(value, "data");
  return (
    typeof field(value, "type") === "string" &&
    typeof occurredAt === "string" &&
    !Number.isNaN(Date.parse(occurredAt)) &&
    isParty(field(data, "actor")) &&
    isParty(field(data, "target"))
  );
}

/**
 * The delivery in `request`, only when its signature verifies over the raw body
 * bytes and its timestamp is inside the replay window; `null` for every
 * refusal, which the route answers with a 401 that says nothing about why.
 * Reads the request body.
 *
 * Throws a `RangeError`, whatever the request carries, for a `now` that is not
 * finite or a `toleranceSeconds` that is not finite and non-negative: either
 * would accept a correctly signed delivery of any age.
 */
export async function readSignedDelivery(
  request: Request,
  secret: string,
  { now = Date.now(), toleranceSeconds = TOLERANCE_SECONDS }: ReplayWindow = {},
): Promise<SignedDelivery | null> {
  if (!Number.isFinite(now)) {
    throw new RangeError(`The webhook clock must be a finite number; received ${now}.`);
  }
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
    throw new RangeError(
      `The webhook replay tolerance must be a finite, non-negative number of seconds; received ${toleranceSeconds}.`,
    );
  }

  const body = await request.text();
  const deliveryId = request.headers.get("udibo-webhook-id");
  const signature = request.headers.get("udibo-webhook-signature");
  const timestampHeader = request.headers.get("udibo-webhook-timestamp") ?? "";
  if (!deliveryId || !signature || !/^\d+$/.test(timestampHeader)) return null;
  const timestamp = Number(timestampHeader);
  if (Math.abs(Math.floor(now / 1000) - timestamp) > toleranceSeconds) return null;

  const expected = createHmac("sha256", keyMaterial(secret))
    .update(`${deliveryId}.${timestamp}.${body}`)
    .digest("base64url");
  if (!listsSignature(signature, `v1,${expected}`)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  return isEvent(parsed) ? { deliveryId, event: parsed } : null;
}
