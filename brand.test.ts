import { assertEquals, assertMatch, assertStringIncludes } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Hono } from "hono";
import { HonoResourceServer } from "@udibo/oauth2/hono/resource-server";

import { realmOf } from "./brand.ts";

const NAMES_A_HEADER_REFUSES = [
  "Acme Portal™",
  "Kyle’s Notes",
  "Łódź Projects",
  "東京ノート",
  "📝 Notes",
  'Acme "Pro" \\ Edition',
];

async function challenge(
  name: string,
  headers: HeadersInit,
): Promise<Response> {
  const resourceServer = new HonoResourceServer<
    { id: string },
    { id: string }
  >({
    resolve: () => ({
      services: {
        tokenService: { getToken: () => Promise.resolve(undefined) },
      },
    }),
    realm: realmOf(name),
  });
  const app = new Hono();
  app.use(resourceServer.protect());
  app.get("/", (c) => c.text("reached"));
  return await app.request("/", { headers });
}

describe("realmOf", () => {
  for (const name of NAMES_A_HEADER_REFUSES) {
    it(`lets a product named ${name} answer 401 with a Bearer challenge, not 500`, async () => {
      const presented: HeadersInit[] = [{}, {
        authorization: "Bearer expired",
      }];
      for (const headers of presented) {
        const response = await challenge(name, headers);
        await response.body?.cancel();

        assertEquals(response.status, 401);
        assertStringIncludes(
          response.headers.get("www-authenticate") ?? "",
          `Bearer realm="${realmOf(name)}"`,
        );
      }
    });
  }

  it("keeps a name's printable ASCII and drops accents, quotes and what has no ASCII form", () => {
    assertEquals(realmOf("Acme Projects"), "Acme Projects");
    assertEquals(realmOf("Café"), "Cafe");
    assertEquals(realmOf("Kyle’s Notes"), "Kyles Notes");
    assertEquals(realmOf("Łódź Projects"), "odz Projects");
    assertEquals(realmOf('Acme "Pro" \\ Edition'), "Acme Pro Edition");
    assertEquals(realmOf("Acme\u00a0Portal "), "Acme Portal");
    for (const name of NAMES_A_HEADER_REFUSES) {
      assertMatch(realmOf(name), /^[\x20\x21\x23-\x5b\x5d-\x7e]+$/);
    }
  });

  it("falls back to a fixed realm when nothing of the name is left", () => {
    assertEquals(realmOf("東京ノート"), "API");
    assertEquals(realmOf("📝"), "API");
    assertEquals(realmOf(""), "API");
  });
});
