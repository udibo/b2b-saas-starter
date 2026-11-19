import { describe, expect, it } from "vitest";

import { DEFAULT_PORT, readConfig } from "./config.ts";

const SECRET = "a".repeat(32);

const COMPLETE = {
  APP_ENV: "production",
  APP_ORIGIN: "https://app.example.com",
  UDIBO_ISSUER: "https://tenant.udibo.com",
  UDIBO_CLIENT_ID: "client",
  UDIBO_CLIENT_SECRET: "secret",
  UDIBO_WEBHOOK_SECRET: "whsec_abc",
  DATABASE_URL: "postgres://localhost/b2b_saas",
  SESSION_SECRET: SECRET,
};

describe("readConfig", () => {
  it("reports all absent required settings together", () => {
    const expected = [
      "APP_ORIGIN is not set.",
      "UDIBO_ISSUER is not set.",
      "UDIBO_CLIENT_ID is not set.",
      "UDIBO_CLIENT_SECRET is not set.",
      "UDIBO_WEBHOOK_SECRET is not set.",
      "DATABASE_URL is not set.",
      "SESSION_SECRET is not set.",
    ];
    expect(() => readConfig({})).toThrow(new Error(expected.join("\n")));
  });

  it("reports missing and malformed settings together without disclosing their values", () => {
    expect(() =>
      readConfig({
        ...COMPLETE,
        APP_ORIGIN: "https://private.example.com/private",
        UDIBO_ISSUER: "not-an-origin",
        UDIBO_CLIENT_ID: " ",
        SESSION_SECRET: "private-secret",
        PORT: "private-port",
      }),
    ).toThrow(
      new Error(
        [
          "APP_ORIGIN must be an origin with no credentials, path, query or fragment.",
          "UDIBO_ISSUER must be an HTTPS origin (HTTP is allowed only on a loopback host).",
          "UDIBO_CLIENT_ID is not set.",
          "Each SESSION_SECRET entry needs at least 32 bytes of entropy. The README shows how to generate one.",
          "PORT must be a port number from 1 to 65535.",
        ].join("\n"),
      ),
    );
  });

  it("reads every documented value", () => {
    expect(readConfig(COMPLETE)).toEqual({
      appEnv: "production",
      appOrigin: "https://app.example.com",
      issuer: "https://tenant.udibo.com",
      clientId: "client",
      clientSecret: "secret",
      webhookSecret: "whsec_abc",
      databaseUrl: "postgres://localhost/b2b_saas",
      sessionSecrets: [SECRET],
      port: DEFAULT_PORT,
    });
  });

  it.each([
    "APP_ORIGIN",
    "UDIBO_ISSUER",
    "UDIBO_CLIENT_ID",
    "UDIBO_CLIENT_SECRET",
    "UDIBO_WEBHOOK_SECRET",
    "DATABASE_URL",
    "SESSION_SECRET",
  ])("stops the boot and names %s when it is missing", (name) => {
    expect(() => readConfig({ ...COMPLETE, [name]: undefined })).toThrow(name);
    expect(() => readConfig({ ...COMPLETE, [name]: "  " })).toThrow(name);
  });

  it("lets the webhook secret be absent only when APP_ENV is exactly development", () => {
    expect(
      readConfig({ ...COMPLETE, APP_ENV: "development", UDIBO_WEBHOOK_SECRET: undefined })
        .webhookSecret,
    ).toBeUndefined();
    for (const appEnv of [undefined, "test", "production", "Development", "dev"]) {
      expect(() =>
        readConfig({ ...COMPLETE, APP_ENV: appEnv, UDIBO_WEBHOOK_SECRET: undefined }),
      ).toThrow("UDIBO_WEBHOOK_SECRET");
    }
  });

  it("keeps a webhook secret given in development", () => {
    expect(
      readConfig({ ...COMPLETE, APP_ENV: "development", UDIBO_WEBHOOK_SECRET: " whsec_abc " })
        .webhookSecret,
    ).toBe("whsec_abc");
  });

  it("drops a trailing slash from an origin and refuses one with a path", () => {
    expect(readConfig({ ...COMPLETE, APP_ORIGIN: "https://app.example.com/" }).appOrigin).toBe(
      "https://app.example.com",
    );
    expect(() => readConfig({ ...COMPLETE, APP_ORIGIN: "https://app.example.com/app" })).toThrow(
      "APP_ORIGIN must be an origin",
    );
    expect(() => readConfig({ ...COMPLETE, UDIBO_ISSUER: "tenant.udibo.com" })).toThrow(
      "UDIBO_ISSUER must be an HTTPS origin",
    );
    expect(() => readConfig({ ...COMPLETE, UDIBO_ISSUER: "ftp://localhost" })).toThrow(
      "UDIBO_ISSUER must be an HTTPS origin",
    );
  });

  it.each(["localhost", "127.0.0.1", "[::1]", "tenant.localhost"])(
    "allows HTTP on the loopback host %s for the app and its issuer",
    (host) => {
      const origin = `http://${host}:8000`;
      expect(readConfig({ ...COMPLETE, APP_ORIGIN: origin, UDIBO_ISSUER: origin })).toMatchObject({
        appOrigin: origin,
        issuer: origin,
      });
    },
  );

  it.each(["tenant.example.com", "localhost.example.com", "notlocalhost", "10.0.0.5"])(
    "refuses HTTP on the non-loopback host %s for the app and its issuer",
    (host) => {
      const origin = `http://${host}:8000`;
      const problem = "must be an HTTPS origin (HTTP is allowed only on a loopback host).";
      expect(() => readConfig({ ...COMPLETE, APP_ORIGIN: origin, UDIBO_ISSUER: origin })).toThrow(
        new Error(`APP_ORIGIN ${problem}\nUDIBO_ISSUER ${problem}`),
      );
    },
  );

  it.each([
    ["a query", "https://app.example.com?query=private"],
    ["a fragment", "https://app.example.com#private"],
    ["credentials", "https://user:private@app.example.com"],
  ])("refuses origins containing %s for the app and its issuer", (_kind, origin) => {
    const problem = "must be an origin with no credentials, path, query or fragment.";
    expect(() => readConfig({ ...COMPLETE, APP_ORIGIN: origin, UDIBO_ISSUER: origin })).toThrow(
      new Error(`APP_ORIGIN ${problem}\nUDIBO_ISSUER ${problem}`),
    );
  });

  it("splits SESSION_SECRET on commas, first entry first, for rotation", () => {
    const next = "b".repeat(40);
    expect(
      readConfig({ ...COMPLETE, SESSION_SECRET: `${next}, ${SECRET}` }).sessionSecrets,
    ).toEqual([next, SECRET]);
  });

  it("refuses a 31-byte session secret, an empty entry, and counts bytes rather than characters", () => {
    expect(() => readConfig({ ...COMPLETE, SESSION_SECRET: "a".repeat(31) })).toThrow("32 bytes");
    expect(() => readConfig({ ...COMPLETE, SESSION_SECRET: `${SECRET},short` })).toThrow(
      "32 bytes",
    );
    expect(() => readConfig({ ...COMPLETE, SESSION_SECRET: `${SECRET},` })).toThrow(
      "no empty entries",
    );
    expect(readConfig({ ...COMPLETE, SESSION_SECRET: "é".repeat(16) }).sessionSecrets).toHaveLength(
      1,
    );
  });

  it("reads PORT and refuses one that is not a port", () => {
    expect(readConfig({ ...COMPLETE, PORT: "  " }).port).toBe(DEFAULT_PORT);
    expect(readConfig({ ...COMPLETE, PORT: "1" }).port).toBe(1);
    expect(readConfig({ ...COMPLETE, PORT: "65535" }).port).toBe(65535);
    for (const port of ["0", "65536", "80a", "1.5"]) {
      expect(() => readConfig({ ...COMPLETE, PORT: port })).toThrow("PORT");
    }
  });
});
