/**
 * Everything this app needs to know about your Udibo Identity tenant, read once at
 * startup so a missing value fails the boot instead of the first request that
 * needed it. The README documents where each value comes from.
 *
 * @module
 */

import { getEnv } from "@udibo/juniper/utils/env";

function requiredEnv(name: string): string {
  const value = getEnv(name);
  if (!value) {
    throw new Error(
      `${name} is not set. Run deno task demo, or follow the README to connect a Udibo Identity tenant.`,
    );
  }
  return value;
}

function origin(name: string): string {
  return requiredEnv(name).replace(/\/$/, "");
}

/** The tenant's issuer origin, e.g. `https://<tenant-id>.udibo.com`. */
export const UDIBO_ISSUER: string = origin("UDIBO_ISSUER");

/** This app's own origin — the base its `/auth/callback` is registered under. */
export const APP_ORIGIN: string = origin("APP_ORIGIN");

/** The tenant application this app signs in as. */
export const UDIBO_CLIENT_ID: string = requiredEnv("UDIBO_CLIENT_ID");

/** That application's client secret. */
export const UDIBO_CLIENT_SECRET: string = requiredEnv("UDIBO_CLIENT_SECRET");

/**
 * The `whsec_…` signing secret of the webhook endpoint pointed at
 * `{APP_ORIGIN}/webhooks/udibo`. Shown once when you register the endpoint,
 * and again from the endpoint's page. Optional only with APP_ENV=development;
 * while absent, the webhook route refuses every delivery.
 */
export const UDIBO_WEBHOOK_SECRET: string | undefined =
  getEnv("APP_ENV") === "development"
    ? getEnv("UDIBO_WEBHOOK_SECRET") || undefined
    : requiredEnv("UDIBO_WEBHOOK_SECRET");

/**
 * The Postgres database this app stores its own data in. `compose.yaml` runs
 * one locally; apply the schema with `deno task db:migrate` before first start.
 */
export const DATABASE_URL: string = requiredEnv("DATABASE_URL");

function sessionSecrets(configured: string): readonly string[] {
  const secrets = configured.split(",").map((secret) => secret.trim());
  if (secrets.some((secret) => secret === "")) {
    throw new Error(
      "SESSION_SECRET is a comma-separated list of secrets with no empty entries.",
    );
  }
  const encoder = new TextEncoder();
  if (secrets.some((secret) => encoder.encode(secret).byteLength < 32)) {
    throw new Error(
      "SESSION_SECRET entries must each have at least 32 bytes of entropy. The README shows how to generate one.",
    );
  }
  return secrets;
}

/**
 * The secrets the browser sessions in this app's database are encrypted
 * under, from `SESSION_SECRET`: one value, or a comma-separated list. The
 * first entry seals every new session; every entry is tried when one is read.
 * To rotate, set `SESSION_SECRET=<new>,<old>`, deploy, and drop `<old>` after
 * the session lifetime (14 days) has passed. Each entry needs at least 32
 * bytes of real entropy, which the README shows how to generate.
 */
export const SESSION_SECRETS: readonly string[] = sessionSecrets(
  requiredEnv("SESSION_SECRET"),
);
