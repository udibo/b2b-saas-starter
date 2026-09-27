import { Hono } from "hono";
import type { RouteLoaderArgs } from "@udibo/juniper";
import { getEnv } from "@udibo/juniper/utils/env";
import { carriesSession } from "@/auth-navigation.ts";
import type { AppSettings } from "@/components/app-context.tsx";
import type { AppEnv } from "@udibo/juniper/server";
import { requestLogger } from "@udibo/oauth2/hono/log";

const app = new Hono<AppEnv>();

app.use(requestLogger());

export default app;

export function loader({ request }: RouteLoaderArgs): AppSettings {
  return {
    hasSession: carriesSession(request),
    isDevelopment: getEnv("APP_ENV") === "development",
  };
}
