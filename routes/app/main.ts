import { Hono } from "hono";
import type { AppEnv } from "@udibo/juniper/server";
import { carriesSession } from "@/auth-navigation.ts";

const app = new Hono<AppEnv>();
app.use(async (c, next) => {
  if (!carriesSession(c.req.raw)) {
    const url = new URL(c.req.url);
    return c.redirect(
      `/auth/login?return_to=${encodeURIComponent(url.pathname + url.search)}`,
    );
  }
  await next();
});
export default app;
