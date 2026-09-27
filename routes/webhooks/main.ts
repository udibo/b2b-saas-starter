/**
 * The webhook consumer, mounted at `/webhooks/*`. It is deliberately outside
 * the BFF: a delivery arrives from your tenant's servers with no session and no
 * bearer token, and its **signature** is the only thing that authenticates it.
 *
 * A refusal answers `401` with a fixed code and nothing about why — never
 * which check failed. Anything but a `2xx` is retried on
 * the published schedule — eight attempts over about 45 hours, then the
 * delivery dead-letters in your log for you to redrive — so failing fast while
 * you are broken is safer than acknowledging what you could not handle.
 *
 * @module
 */

import { Hono } from "hono";
import type { AppEnv } from "@udibo/juniper/server";

import { UDIBO_WEBHOOK_SECRET } from "@/config.ts";
import { recordDelivery } from "@/data/activity.ts";
import { readSignedDelivery } from "@/udibo/webhook.ts";

const app = new Hono<AppEnv>();

app.post("/udibo", async (c) => {
  if (!UDIBO_WEBHOOK_SECRET) return c.json({ error: "invalid_signature" }, 401);
  const delivery = await readSignedDelivery(c.req.raw, UDIBO_WEBHOOK_SECRET);
  if (!delivery) return c.json({ error: "invalid_signature" }, 401);
  await recordDelivery(delivery);
  return c.body(null, 204);
});

export default app;
