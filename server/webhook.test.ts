import { createHmac, randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { readSignedDelivery, TOLERANCE_SECONDS } from "./webhook.ts";

const KEY = randomBytes(32);
const SECRET = `whsec_${KEY.toString("base64url")}`;
const NOW = Date.UTC(2026, 9, 11, 12);

const EVENT = {
  id: "evt_1",
  type: "admin.organization.update",
  occurredAt: "2026-10-11T12:00:00.000Z",
  tenantId: "tenant",
  data: { actor: { type: "user", id: "u1" }, target: { type: "organization", id: "o1" } },
};

function sign(key: Buffer, deliveryId: string, timestamp: number, body: string): string {
  return `v1,${createHmac("sha256", key).update(`${deliveryId}.${timestamp}.${body}`).digest("base64url")}`;
}

function delivery(
  overrides: { body?: string; signature?: string; timestamp?: number; id?: string | null } = {},
): Request {
  const body = overrides.body ?? JSON.stringify(EVENT);
  const timestamp = overrides.timestamp ?? Math.floor(NOW / 1000);
  const id = overrides.id === undefined ? "dlv_1" : overrides.id;
  const headers = new Headers({
    "udibo-webhook-timestamp": String(timestamp),
    "udibo-webhook-signature": overrides.signature ?? sign(KEY, id ?? "", timestamp, body),
  });
  if (id !== null) headers.set("udibo-webhook-id", id);
  return new Request("https://app.example.com/webhooks/udibo", { method: "POST", headers, body });
}

describe("readSignedDelivery", () => {
  it("returns a delivery signed over its raw bytes with the endpoint's secret", async () => {
    expect(await readSignedDelivery(delivery(), SECRET, { now: NOW })).toEqual({
      deliveryId: "dlv_1",
      event: EVENT,
    });
  });

  it("refuses a body changed after signing", async () => {
    const body = JSON.stringify(EVENT);
    const signature = sign(KEY, "dlv_1", Math.floor(NOW / 1000), body);
    const changed = body.replace("update", "delete");
    expect(changed).not.toBe(body);
    expect(
      await readSignedDelivery(delivery({ body: changed, signature }), SECRET, { now: NOW }),
    ).toBeNull();
  });

  it("refuses a body re-serialized after signing, even though it parses the same", async () => {
    const body = JSON.stringify(EVENT, null, 2);
    const signature = sign(KEY, "dlv_1", Math.floor(NOW / 1000), JSON.stringify(EVENT));
    expect(
      await readSignedDelivery(delivery({ body, signature }), SECRET, { now: NOW }),
    ).toBeNull();
  });

  it("refuses a delivery signed with another secret", async () => {
    const other = `whsec_${randomBytes(32).toString("base64url")}`;
    expect(await readSignedDelivery(delivery(), other, { now: NOW })).toBeNull();
  });

  it("refuses a signature entry of another length without throwing", async () => {
    expect(
      await readSignedDelivery(delivery({ signature: "v1,short" }), SECRET, { now: NOW }),
    ).toBeNull();
  });

  it("accepts a header listing another entry before the matching one", async () => {
    const body = JSON.stringify(EVENT);
    const timestamp = Math.floor(NOW / 1000);
    const signature = `${sign(randomBytes(32), "dlv_1", timestamp, body)} ${sign(KEY, "dlv_1", timestamp, body)}`;
    expect(await readSignedDelivery(delivery({ signature }), SECRET, { now: NOW })).not.toBeNull();
  });

  it("refuses a timestamp outside the replay window, in either direction", async () => {
    const seconds = Math.floor(NOW / 1000);
    for (const timestamp of [seconds - TOLERANCE_SECONDS - 1, seconds + TOLERANCE_SECONDS + 1]) {
      expect(await readSignedDelivery(delivery({ timestamp }), SECRET, { now: NOW })).toBeNull();
    }
    for (const timestamp of [seconds - TOLERANCE_SECONDS, seconds + TOLERANCE_SECONDS]) {
      expect(
        await readSignedDelivery(delivery({ timestamp }), SECRET, { now: NOW }),
      ).not.toBeNull();
    }
  });

  it("refuses a delivery missing its id, or signed at a timestamp that is not whole seconds", async () => {
    expect(await readSignedDelivery(delivery({ id: null }), SECRET, { now: NOW })).toBeNull();
    for (const name of ["udibo-webhook-signature", "udibo-webhook-timestamp"]) {
      const missingHeader = delivery();
      missingHeader.headers.delete(name);
      expect(await readSignedDelivery(missingHeader, SECRET, { now: NOW })).toBeNull();
    }
    const fractional = delivery({ timestamp: Math.floor(NOW / 1000) + 0.5 });
    expect(await readSignedDelivery(fractional, SECRET, { now: NOW })).toBeNull();
  });

  it("refuses a signed body that is not an event", async () => {
    for (const body of ["not json", "null", "true", JSON.stringify({ type: "x" })]) {
      expect(await readSignedDelivery(delivery({ body }), SECRET, { now: NOW })).toBeNull();
    }
  });

  it.each([
    ["event type", { ...EVENT, type: null }],
    ["occurrence timestamp", { ...EVENT, occurredAt: 0 }],
    ["unparseable timestamp", { ...EVENT, occurredAt: "not a time" }],
    ["event data", { ...EVENT, data: null }],
    ["actor", { ...EVENT, data: { ...EVENT.data, actor: null } }],
    ["target", { ...EVENT, data: { ...EVENT.data, target: "account" } }],
  ] as const)("refuses a well-signed delivery with an invalid %s", async (_field, event) => {
    const request = delivery({ body: JSON.stringify(event) });
    expect(await readSignedDelivery(request, SECRET, { now: NOW })).toBeNull();
  });

  it.each(["whsec_not base64!", "whsec_abcde"])(
    "uses the literal bytes for a secret with invalid base64url encoding (%s)",
    async (raw) => {
      const body = JSON.stringify(EVENT);
      const timestamp = Math.floor(NOW / 1000);
      const signature = sign(Buffer.from(raw), "dlv_1", timestamp, body);
      expect(await readSignedDelivery(delivery({ signature }), raw, { now: NOW })).not.toBeNull();
    },
  );
});

describe("readSignedDelivery replay window", () => {
  const yearOld = Math.floor(NOW / 1000) - 365 * 24 * 60 * 60;

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])("refuses a %s clock instead of judging a year-old delivery", async (_, now) => {
    await expect(
      readSignedDelivery(delivery({ timestamp: yearOld }), SECRET, { now }),
    ).rejects.toThrow(
      new RangeError(`The webhook clock must be a finite number; received ${now}.`),
    );
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["negative", -1],
  ])("refuses a %s tolerance instead of judging a year-old delivery", async (_, tolerance) => {
    await expect(
      readSignedDelivery(delivery({ timestamp: yearOld }), SECRET, {
        now: NOW,
        toleranceSeconds: tolerance,
      }),
    ).rejects.toThrow(
      new RangeError(
        `The webhook replay tolerance must be a finite, non-negative number of seconds; received ${tolerance}.`,
      ),
    );
  });

  it("refuses an invalid clock even when the request carries no headers", async () => {
    const request = new Request("https://app.example.com/webhooks/udibo", { method: "POST" });
    await expect(readSignedDelivery(request, SECRET, { now: Number.NaN })).rejects.toThrow(
      RangeError,
    );
  });

  it("with a zero tolerance accepts only the exact signing second", async () => {
    const options = { now: NOW, toleranceSeconds: 0 };
    expect(await readSignedDelivery(delivery(), SECRET, options)).not.toBeNull();
    const secondLate = delivery({ timestamp: Math.floor(NOW / 1000) - 1 });
    expect(await readSignedDelivery(secondLate, SECRET, options)).toBeNull();
  });
});
