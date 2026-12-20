import { hkdfSync, randomBytes } from "node:crypto";

import { Hono } from "hono";
import { expect, it } from "vitest";

import { Secret } from "@udibo/oauth2/client";
import { EncryptedCookieAuthRequestStorage } from "@udibo/oauth2/hono/bff";

import { pendingSignInStorage } from "./pending-sign-ins.ts";

it("reads and writes the version-one pending sign-in cookie over local HTTP", async () => {
  const secret = randomBytes(32).toString("base64url");
  const key = Buffer.from(
    hkdfSync("sha256", secret, new Uint8Array(0), "pending-sign-ins:cookie-key:v1", 32),
  ).toString("base64url");
  const previous = new EncryptedCookieAuthRequestStorage({
    secret: key,
    cookie: { secure: false },
  });
  const current = pendingSignInStorage({ secrets: [secret], secure: false });
  const record = {
    codeVerifier: new Secret(randomBytes(32).toString("base64url")),
    returnTo: "/workspace",
    createdAt: Date.now(),
  };

  for (const [writer, reader] of [
    [previous, current],
    [current, previous],
  ] as const) {
    const app = new Hono()
      .post("/start", async (c) => {
        await writer.forRequest(c).set("state", record);
        return c.body(null, 204);
      })
      .get("/resume", async (c) => {
        const resumed = await reader.forRequest(c).get("state");
        return c.json({ ...resumed, codeVerifier: resumed?.codeVerifier?.expose() });
      });

    const start = await app.request("/start", { method: "POST" });
    const [line = ""] = start.headers.getSetCookie();
    expect(line).not.toMatch(/^__Host-|; Secure/i);
    const [cookie = ""] = line.split(";");
    const resumed = await app.request("/resume", { headers: { cookie } });
    expect(await resumed.json()).toEqual({ ...record, codeVerifier: record.codeVerifier.expose() });
  }
});
