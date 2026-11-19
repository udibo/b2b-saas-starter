/**
 * Everything this app reads from its environment, checked once at startup so a
 * missing value stops the boot instead of failing the first request that
 * needed it. The README says where each value comes from.
 *
 * @module
 */

/** The fewest bytes a `SESSION_SECRET` entry may have. */
export const MIN_SESSION_SECRET_BYTES = 32;

/** The port `pnpm start` listens on when `PORT` is unset. */
export const DEFAULT_PORT = 8007;

/** This app's configuration, read by {@linkcode readConfig}. */
export interface Config {
  /** `APP_ENV`: `development` relaxes the webhook secret, and nothing else. */
  appEnv: string | undefined;
  /** `APP_ORIGIN`: this app's own origin, the base its callback is registered under. */
  appOrigin: string;
  /** `UDIBO_ISSUER`: your tenant's issuer origin, `https://<tenant-id>.udibo.com`. */
  issuer: string;
  /** `UDIBO_CLIENT_ID`: the confidential application this app signs in as. */
  clientId: string;
  /** `UDIBO_CLIENT_SECRET`: that application's client secret. */
  clientSecret: string;
  /**
   * `UDIBO_WEBHOOK_SECRET`: the `whsec_` signing secret of the endpoint at
   * `{APP_ORIGIN}/webhooks/udibo`. Absent only with `APP_ENV=development`,
   * and then every delivery is refused.
   */
  webhookSecret: string | undefined;
  /** `DATABASE_URL`: the Postgres this app keeps its own data in. */
  databaseUrl: string;
  /**
   * `SESSION_SECRET`, split on commas: the first entry seals new sessions and
   * every entry is tried on read, which is how a secret rotates.
   */
  sessionSecrets: string[];
  /** `PORT`: where `pnpm start` listens. */
  port: number;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function usesHttpsOrLoopbackHttp(url: URL): boolean {
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" &&
      (LOOPBACK_HOSTS.has(url.hostname) || url.hostname.endsWith(".localhost")))
  );
}

function origin(value: string, name: string, problems: string[]): string {
  if (!value) return value;
  const url = URL.parse(value);
  if (url === null || !usesHttpsOrLoopbackHttp(url)) {
    problems.push(`${name} must be an HTTPS origin (HTTP is allowed only on a loopback host).`);
  } else if (url.origin !== value.replace(/\/$/, "")) {
    problems.push(`${name} must be an origin with no credentials, path, query or fragment.`);
  } else {
    return url.origin;
  }
  return value;
}

function sessionSecrets(configured: string, problems: string[]): string[] {
  const secrets = configured.split(",").map((secret) => secret.trim());
  if (!configured) return secrets;
  if (secrets.some((secret) => secret === "")) {
    problems.push("SESSION_SECRET is a comma-separated list of secrets with no empty entries.");
  } else if (secrets.some((secret) => Buffer.byteLength(secret) < MIN_SESSION_SECRET_BYTES)) {
    problems.push(
      `Each SESSION_SECRET entry needs at least ${MIN_SESSION_SECRET_BYTES} bytes of entropy. The README shows how to generate one.`,
    );
  }
  return secrets;
}

function port(value: string | undefined, problems: string[]): number {
  if (value === undefined || value.trim() === "") return DEFAULT_PORT;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    problems.push("PORT must be a port number from 1 to 65535.");
  }
  return parsed;
}

/**
 * Reads and checks this app's configuration from `env`.
 *
 * @throws Error listing each missing or malformed setting
 */
export function readConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const problems: string[] = [];
  function required(name: string): string {
    const value = env[name]?.trim() ?? "";
    if (!value) problems.push(`${name} is not set.`);
    return value;
  }

  function requiredOrigin(name: string): string {
    return origin(required(name), name, problems);
  }

  const config: Config = {
    appEnv: env.APP_ENV,
    appOrigin: requiredOrigin("APP_ORIGIN"),
    issuer: requiredOrigin("UDIBO_ISSUER"),
    clientId: required("UDIBO_CLIENT_ID"),
    clientSecret: required("UDIBO_CLIENT_SECRET"),
    webhookSecret:
      env.APP_ENV === "development"
        ? env.UDIBO_WEBHOOK_SECRET?.trim() || undefined
        : required("UDIBO_WEBHOOK_SECRET"),
    databaseUrl: required("DATABASE_URL"),
    sessionSecrets: sessionSecrets(required("SESSION_SECRET"), problems),
    port: port(env.PORT, problems),
  };
  if (problems.length) throw new Error(problems.join("\n"));
  return config;
}
