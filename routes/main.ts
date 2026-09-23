/**
 * Root server middleware. Kept thin — request logging only. The integration
 * lives in the nested route groups: `routes/auth/` (the BFF), `routes/api/`
 * (this app's own API), and `routes/webhooks/` (the signature-verifying
 * consumer). Sign-in itself lives on your tenant's hosted pages, not here.
 *
 * @module
 */

import { Hono } from "hono";
import type { AppEnv } from "@udibo/juniper/server";
import { requestLogger } from "@udibo/oauth2/hono/log";

const app = new Hono<AppEnv>();

app.use(requestLogger());

export default app;
