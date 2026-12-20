import { randomBytes } from "node:crypto";

import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import type { AuthRequestRecord, AuthRequestStorage } from "@udibo/oauth2/client";
import { EncryptedCookieAuthRequestStorage } from "@udibo/oauth2/hono/bff";
import type { AuthRequestStorageFactory } from "@udibo/oauth2/hono/bff";
import { Secret } from "@udibo/oauth2/server";
import { runAuthRequestStorageContractTests } from "@udibo/oauth2/testing/contract";

import { MAX_PENDING_SIGN_INS, pendingSignInStorage } from "./pending-sign-ins.ts";

const secret = (): string => randomBytes(32).toString("base64url");

function record(returnTo: string): AuthRequestRecord {
  return {
    codeVerifier: new Secret(randomBytes(32).toString("base64url")),
    returnTo,
    createdAt: Date.now(),
  };
}

/** One browser starting sign-ins against `store`, carrying the cookie each start sets into the next. */
function browserOf(store: AuthRequestStorageFactory) {
  let cookie = "";
  const app = new Hono().post("/:state", async (c) => {
    await store.forRequest(c).set(c.req.param("state"), record(`/${c.req.param("state")}`));
    return c.body(null, 204);
  });
  return {
    get cookie(): string {
      return cookie;
    },
    async start(state: string): Promise<string[]> {
      const response = await app.request(`/${state}`, { method: "POST", headers: { cookie } });
      const set = response.headers.getSetCookie();
      cookie = set.map((line) => line.split(";")[0]).join("; ");
      return set;
    },
  };
}

async function held(store: AuthRequestStorageFactory, cookie: string, state: string) {
  const app = new Hono().get("/:state", async (c) =>
    c.json(await store.forRequest(c).get(c.req.param("state"))),
  );
  const response = await app.request(`/${state}`, { headers: { cookie } });
  return (await response.json()) as AuthRequestRecord | null;
}

/**
 * `store` as one browser sees it: each call is a request of its own carrying
 * the cookie in `jar`, which the answer's `Set-Cookie` replaces.
 */
function asBrowser(store: AuthRequestStorageFactory, jar = { cookie: "" }): AuthRequestStorage {
  async function call<T>(use: (storage: AuthRequestStorage) => T | Promise<T>): Promise<T> {
    let result: T | undefined;
    const app = new Hono().post("/", async (c) => {
      result = await use(store.forRequest(c));
      return c.body(null, 204);
    });
    const response = await app.request("/", { method: "POST", headers: { cookie: jar.cookie } });
    for (const line of response.headers.getSetCookie()) {
      jar.cookie = /max-age=0/i.test(line) ? "" : (line.split(";")[0] ?? "");
    }
    return result as T;
  }
  return {
    get: (state) => call((storage) => storage.get(state)),
    set: (state, value) => call((storage) => storage.set(state, value)),
    delete: (state) => call((storage) => storage.delete(state)),
    take: (state) => call((storage) => storage.take(state)),
    clear: () => call((storage) => storage.clear()),
  };
}

runAuthRequestStorageContractTests({
  describeName: "pendingSignInStorage satisfies the AuthRequestStorage contract for one browser",
  atomicTake: false,
  makeStore: () => asBrowser(pendingSignInStorage({ secrets: [secret()], secure: false })),
});

describe("pendingSignInStorage", () => {
  it("carries the max_age a sign-in started with, and whether its browser chose the scope, to another instance", async () => {
    const shared = secret();
    const jar = { cookie: "" };
    const pinned = { ...record("/pinned"), maxAge: 300, scopeForwarded: false };
    const unpinned = { ...record("/unpinned"), maxAge: null, scopeForwarded: true };
    const started = asBrowser(pendingSignInStorage({ secrets: [shared], secure: false }), jar);
    await started.set("pinned", pinned);
    await started.set("unpinned", unpinned);
    const finishing = asBrowser(pendingSignInStorage({ secrets: [shared], secure: false }), jar);
    expect(await finishing.get("pinned")).toStrictEqual(pinned);
    expect(await finishing.get("unpinned")).toStrictEqual(unpinned);
  });

  it("keeps only the newest sign-ins a browser started, up to the limit", async () => {
    const store = pendingSignInStorage({ secrets: [secret()], secure: false });
    const browser = browserOf(store);
    const states = Array.from({ length: MAX_PENDING_SIGN_INS + 4 }, (_, index) => `s${index}`);
    for (const state of states) await browser.start(state);
    const kept = await Promise.all(
      states.map(async (state) => (await held(store, browser.cookie, state)) !== null),
    );
    expect(kept).toEqual(states.map((_, index) => index >= states.length - MAX_PENDING_SIGN_INS));
  });

  it("opens on another instance configured with the same first secret", async () => {
    const first = secret();
    const browser = browserOf(pendingSignInStorage({ secrets: [first], secure: false }));
    await browser.start("started-on-one");
    const another = pendingSignInStorage({ secrets: [first, secret()], secure: false });
    expect(await held(another, browser.cookie, "started-on-one")).toMatchObject({
      returnTo: "/started-on-one",
    });
  });

  it("opens under the first secret only, so an older entry reads nothing", async () => {
    const current = secret();
    const browser = browserOf(pendingSignInStorage({ secrets: [current], secure: false }));
    await browser.start("before-rotation");
    const rotated = pendingSignInStorage({ secrets: [secret(), current], secure: false });
    expect(await held(rotated, browser.cookie, "before-rotation")).toBeNull();
  });

  it("is not keyed by the session secret itself", async () => {
    const shared = secret();
    const browser = browserOf(pendingSignInStorage({ secrets: [shared], secure: false }));
    await browser.start("separate-key");
    const raw = new EncryptedCookieAuthRequestStorage({
      secret: shared,
      cookie: { secure: false },
    });
    expect(await held(raw, browser.cookie, "separate-key")).toBeNull();
  });

  it("sets a Secure, host-only cookie when the app is served over https", async () => {
    const browser = browserOf(pendingSignInStorage({ secrets: [secret()], secure: true }));
    const [line = ""] = await browser.start("over-https");
    expect(line).toMatch(/^__Host-/);
    expect(line).toMatch(/; Secure/);
  });

  it("refuses to start without a secret", () => {
    expect(() => pendingSignInStorage({ secrets: [], secure: true })).toThrow(/SESSION_SECRET/);
  });
});
