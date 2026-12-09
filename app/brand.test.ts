import { Hono } from "hono";
import { describe, expect, it } from "vitest";

import { HonoResourceServer } from "@udibo/oauth2/hono/resource-server";

import { APP_NAME, pageTitle, REALM, realmOf, SUPPORT_EMAIL, TAGLINE } from "./brand.ts";

const NAMES_A_HEADER_REFUSES = [
  "Acme Portal™",
  "Kyle’s Notes",
  "Łódź Projects",
  "東京ノート",
  "📝 Notes",
  'Acme "Pro" \\ Edition',
];

async function challenge(name: string, headers: HeadersInit): Promise<Response> {
  const resourceServer = new HonoResourceServer<{ client: { id: string }; user: { id: string } }>({
    resolve: () => ({
      services: { tokenService: { getToken: () => Promise.resolve(undefined) } },
    }),
    realm: realmOf(name),
  });
  const app = new Hono();
  app.use(resourceServer.protect());
  app.get("/", (c) => c.text("reached"));
  return await app.request("/", { headers });
}

it("supplies a product name, a tagline and a support address", () => {
  expect(APP_NAME.trim()).not.toBe("");
  expect(TAGLINE.trim()).not.toBe("");
  expect(SUPPORT_EMAIL).toMatch(/^[^\s@]+@[^\s@]+$/);
});

describe("realmOf", () => {
  it.each(NAMES_A_HEADER_REFUSES)(
    "lets a product named %s answer 401 with a Bearer challenge, not 500",
    async (name) => {
      const presented: HeadersInit[] = [{}, { authorization: "Bearer expired" }];
      for (const headers of presented) {
        const response = await challenge(name, headers);
        await response.body?.cancel();
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toContain(
          `Bearer realm="${realmOf(name)}"`,
        );
      }
    },
  );

  it("keeps printable ASCII and drops accents, quotes and what has no ASCII form", () => {
    expect(realmOf("Acme Projects")).toBe("Acme Projects");
    expect(realmOf("Café")).toBe("Cafe");
    expect(realmOf("Kyle’s Notes")).toBe("Kyles Notes");
    expect(realmOf("Łódź Projects")).toBe("odz Projects");
    expect(realmOf('Acme "Pro" \\ Edition')).toBe("Acme Pro Edition");
    expect(realmOf("Acme Portal ")).toBe("Acme Portal");
    for (const name of NAMES_A_HEADER_REFUSES) {
      expect(realmOf(name)).toMatch(/^[\x20\x21\x23-\x5b\x5d-\x7e]+$/);
    }
  });

  it("falls back to a fixed realm when nothing of the name is left", () => {
    expect(realmOf("東京ノート")).toBe("API");
    expect(realmOf("")).toBe("API");
  });

  it("derives the API's realm from the product name", () => {
    expect(REALM).toBe(realmOf(APP_NAME));
  });
});

describe("pageTitle", () => {
  it("names the page, then the product", () => {
    expect(pageTitle("Projects")).toBe(`Projects · ${APP_NAME}`);
    expect(pageTitle()).toBe(APP_NAME);
  });
});
