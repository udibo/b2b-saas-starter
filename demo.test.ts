/** Exercises the runnable demo as a fork, including sign-in and database isolation. */
import {
  assert,
  assertEquals,
  assertFalse,
  assertMatch,
  assertStringIncludes,
} from "@std/assert";
import { deadline } from "@std/async";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { Client } from "pg";

import { migrateDatabase } from "./db/migrate.ts";
import { DEMO_ORGANIZATIONS, seedDatabase } from "./db/seed.ts";

class Browser {
  #cookies = new Map<string, string>();

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set(
      "cookie",
      [...this.#cookies].map(([key, value]) => `${key}=${value}`).join("; "),
    );
    const response = await fetch(url, { ...init, headers, redirect: "manual" });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      this.#cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  async signIn(origin: string, organization?: string): Promise<void> {
    let url = `${origin}/auth/login${
      organization ? `?organization=${organization}` : ""
    }`;
    for (let hop = 0; hop < 10; hop++) {
      const response = await this.fetch(url);
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) {
        assertEquals(response.status, 200);
        return;
      }
      url = new URL(location, url).href;
    }
    throw new Error("sign-in exceeded ten redirects");
  }

  async page(
    origin: string,
    path: string,
  ): Promise<{ response: Response; html: string }> {
    const response = await this.fetch(`${origin}${path}`);
    return { response, html: await response.text() };
  }

  async api(origin: string, path: string, method = "GET", body?: unknown) {
    const response = await this.fetch(`${origin}/api${path}`, {
      method,
      headers: body === undefined
        ? { "x-csrf": "1", origin }
        : { "x-csrf": "1", origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
}

async function stop(child: Deno.ChildProcess): Promise<void> {
  try {
    child.kill();
  } catch (error) {
    if (
      !(error instanceof TypeError || error instanceof Deno.errors.NotFound)
    ) {
      throw error;
    }
  }
  await child.status;
}

async function withDemo(
  databaseUrl: string,
  args: string[],
  run: (origin: string, printed: string) => Promise<void>,
): Promise<void> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["run", "-P=demo", "demo.ts", ...args],
    cwd: import.meta.dirname,
    env: {
      DATABASE_URL: databaseUrl,
      DENO_SERVE_ADDRESS: "tcp:127.0.0.1:0",
      OTEL_DENO: "false",
    },
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const ready = Promise.withResolvers<string>();
  const errors = new Response(child.stderr).text();
  let printed = "";
  const drained = (async () => {
    for await (
      const chunk of child.stdout.pipeThrough(new TextDecoderStream())
    ) {
      printed += chunk;
      if (printed.includes("Ctrl-C stops the demo.")) ready.resolve(printed);
    }
    ready.reject(new Error(`Demo exited before ready: ${await errors}`));
  })();
  try {
    const output = await deadline(ready.promise, 60_000);
    const origin = output.match(
      /Open (http:\/\/127\.0\.0\.1:\d+) and choose Sign in\./,
    )?.[1];
    assert(origin, output);
    await run(origin, output);
  } finally {
    await stop(child);
    await drained;
    await errors;
  }
}

describe("the B2B demo", () => {
  const base = `b2b_demo_${crypto.randomUUID().slice(0, 8)}_%61`;
  const demoName = `${base}_demo`;
  const neighbor = `${base.replace("%61", "a")}_demo`;
  const seededName = `${base.replace("%61", "a")}_seeded`;
  const configured = new URL(Deno.env.get("DATABASE_URL")!);
  let admin: Client;

  function connection(name: string): Client {
    const url = new URL(configured);
    url.pathname = `/${encodeURIComponent(name)}`;
    return new Client({ connectionString: url.href });
  }

  async function drop(): Promise<void> {
    if (!admin) return;
    try {
      for (const name of [base, demoName, neighbor, seededName]) {
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }
    } finally {
      await admin.end();
    }
  }

  beforeAll(async () => {
    admin = connection("postgres");
    await admin.connect();
    try {
      for (const name of [base, neighbor]) {
        await admin.query(`CREATE DATABASE "${name}"`);
        const db = connection(name);
        await db.connect();
        try {
          await db.query(
            "CREATE TABLE sentinel (value text); INSERT INTO sentinel VALUES ('keep me')",
          );
        } finally {
          await db.end();
        }
      }
      configured.pathname = `/${encodeURIComponent(base)}`;
    } catch (error) {
      await drop();
      throw error;
    }
  });
  afterAll(drop);

  it("demonstrates organization authorization and persists only its isolated demo data", async () => {
    await withDemo(configured.href, ["ada"], async (origin, output) => {
      for (const person of ["ada", "grace", "alan", "newbie"]) {
        assertStringIncludes(output, person);
      }
      const browser = new Browser();
      await browser.signIn(origin);
      const workspace = await browser.page(origin, "/app/projects");
      assertStringIncludes(workspace.html, 'aria-label="Your account"');
      assertStringIncludes(
        workspace.html,
        '<span class="min-w-0 truncate">ada</span>',
      );
      assertStringIncludes(workspace.html, '"organizationId":"demo-acme"');
      assertEquals(
        workspace.response.headers.get("cache-control"),
        "private, no-store",
      );
      const projects = await browser.api(origin, "/projects");
      assertEquals(projects.status, 200);
      assertEquals(projects.body.organizationId, "demo-acme");
      assertEquals(projects.body.canCreate, true);
      const created = await browser.api(origin, "/projects", "POST", {
        name: "Launch",
      });
      assertEquals(created.status, 201);
      assertEquals(created.body.project.organizationId, "demo-acme");
      assertEquals(
        (await browser.api(
          origin,
          "/projects/demo-acme-roadmap/archive",
          "POST",
        )).status,
        200,
      );
      await browser.signIn(origin, "initech");
      const switched = await browser.page(origin, "/app/projects");
      assertStringIncludes(switched.html, '"organizationId":"demo-initech"');
      const initech = await browser.api(origin, "/projects");
      assertEquals(initech.body.organizationId, "demo-initech");
      assertEquals(initech.body.canCreate, false);
      assertEquals(
        (await browser.api(origin, "/projects", "POST", { name: "Launch" }))
          .status,
        403,
      );
      assertEquals(
        (await browser.api(
          origin,
          "/projects/demo-initech-roadmap/archive",
          "POST",
        )).status,
        403,
      );
    });

    await withDemo(configured.href, [], async (origin) => {
      const browser = new Browser();
      await browser.signIn(origin);
      const projects = await browser.api(origin, "/projects");
      assertEquals(
        projects.body.projects.find((project: { id: string }) =>
          project.id === "demo-acme-roadmap"
        ).archived,
        true,
      );
    });
    await withDemo(configured.href, ["--reset"], async (origin) => {
      const browser = new Browser();
      await browser.signIn(origin);
      const projects = await browser.api(origin, "/projects");
      assertEquals(
        projects.body.projects.find((project: { id: string }) =>
          project.id === "demo-acme-roadmap"
        ).archived,
        false,
      );
    });
    for (const name of [base, neighbor]) {
      const db = connection(name);
      await db.connect();
      try {
        assertEquals((await db.query("SELECT value FROM sentinel")).rows, [{
          value: "keep me",
        }]);
        assertEquals(
          (await db.query("SELECT to_regclass('public.projects') AS projects"))
            .rows[0].projects,
          null,
        );
      } finally {
        await db.end();
      }
    }
  });

  it("answers the App access screen as ada, whose Acme powers come from the Project lead role", async () => {
    await withDemo(configured.href, ["ada"], async (origin) => {
      const browser = new Browser();
      await browser.signIn(origin);
      const acme = "/organizations/demo-acme";
      const options = await browser.api(origin, `${acme}/member-roles`);
      assertEquals(options.status, 200);
      const lead = (options.body.roles as { id?: string; slug: string }[])
        .find((role) => role.slug === "project-lead");
      assert(lead?.id, "the screen offers the role by the id it grants");
      const held = async (userId: string) => {
        const answer = await browser.api(
          origin,
          `${acme}/members/${userId}/roles`,
        );
        assertEquals(answer.status, 200);
        return (answer.body.roles as { name: string }[]).map((role) =>
          role.name
        );
      };
      assertEquals(await held("ada"), ["Project lead"]);
      assertEquals(await held("alan"), []);
      assertEquals(
        (await browser.api(origin, `${acme}/members/alan/roles`, "POST", {
          roleId: lead.id,
        })).status,
        201,
      );
      assertEquals(await held("alan"), ["Project lead"]);
      assertEquals(
        (await browser.api(
          origin,
          `${acme}/members/ada/roles/${lead.id}`,
          "DELETE",
        )).status,
        204,
      );
      assertEquals(
        (await browser.api(
          origin,
          "/projects/demo-acme-roadmap/archive",
          "POST",
        )).status,
        403,
        "revoking the role takes archive in Acme away on the next request",
      );
      assertEquals(
        (await browser.api(origin, "/projects")).body.canCreate,
        false,
      );
    });
  });

  it("seeds the sample projects once, in the organizations the demo registers", async () => {
    await admin.query(`CREATE DATABASE "${seededName}"`);
    const seeded = new URL(configured);
    seeded.pathname = `/${encodeURIComponent(seededName)}`;
    await migrateDatabase(seeded.href);
    await seedDatabase(seeded.href);
    await seedDatabase(seeded.href);
    const db = connection(seededName);
    await db.connect();
    try {
      assertEquals(
        (await db.query(
          'SELECT id, organization_id AS "organizationId", name FROM projects ORDER BY id',
        )).rows,
        DEMO_ORGANIZATIONS.flatMap(({ id }) => [
          { id: `${id}-onboarding`, organizationId: id, name: "Onboarding" },
          { id: `${id}-roadmap`, organizationId: id, name: "Roadmap" },
        ]),
      );
    } finally {
      await db.end();
    }
    assertEquals(
      DEMO_ORGANIZATIONS.map(({ id }) => id),
      ["demo-acme", "demo-initech"],
    );
  });

  for (const person of ["grace", "alan", "newbie"]) {
    it(`runs the documented ${person} persona`, async () => {
      await withDemo(configured.href, [person], async (origin, output) => {
        assertStringIncludes(output, `Signed-in persona: ${person}`);
        const browser = new Browser();
        await browser.signIn(origin);
        const organizations = await browser.api(origin, "/organizations");
        assertEquals(organizations.status, 200);
        if (person === "newbie") {
          assertEquals(organizations.body.organizations, []);
          assertEquals(
            (await browser.api(origin, "/projects")).body.projects,
            [],
          );
        } else {
          assertEquals(organizations.body.organizations[0].roles, [
            person === "grace" ? "admin" : "member",
          ]);
          const listed = await browser.api(origin, "/projects");
          assertEquals(listed.body.canCreate, false);
          assertEquals(
            (await browser.api(
              origin,
              "/projects/demo-acme-roadmap/archive",
              "POST",
            )).status,
            403,
          );
          assertEquals(
            (await browser.api(origin, "/projects", "POST", {
              name: "Launch",
            })).status,
            403,
          );
        }
      });
    });
  }
});

const REFUSAL_DEADLINE_MS = 30_000;

async function runDemoToExit(
  args: string[],
  databaseUrl: string,
): Promise<{ code: number; stderr: string }> {
  const signal = AbortSignal.timeout(REFUSAL_DEADLINE_MS);
  const { code, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-P=demo", "demo.ts", ...args],
    cwd: import.meta.dirname,
    env: { DATABASE_URL: databaseUrl, OTEL_DENO: "false" },
    stdin: "null",
    stdout: "null",
    stderr: "piped",
    signal,
  }).output();
  assertFalse(
    signal.aborted,
    `demo.ts ${args.join(" ")} did not exit within ${REFUSAL_DEADLINE_MS} ms`,
  );
  return { code, stderr: new TextDecoder().decode(stderr) };
}

Deno.test("rejects unsafe demo database names and unknown personas before connecting", async () => {
  for (const name of ["", "a".repeat(59), "界".repeat(20)]) {
    const result = await runDemoToExit(
      ["--reset"],
      `postgres://nobody@127.0.0.1:9/${encodeURIComponent(name)}`,
    );
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "1 to 58 UTF-8 bytes");
  }
  const result = await runDemoToExit(
    ["unknown", "--reset"],
    "postgres://nobody@127.0.0.1:9/demo",
  );
  assertEquals(result.code, 1);
  assertStringIncludes(result.stderr, "Usage: deno task demo");
});

Deno.test("exits nonzero without hanging when Postgres accepts the connection and never answers", async () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const held: Deno.Conn[] = [];
  const accepting = (async () => {
    try {
      for await (const connection of listener) held.push(connection);
    } catch (error) {
      if (!(error instanceof Deno.errors.BadResource)) throw error;
    }
  })();
  try {
    const result = await runDemoToExit(
      ["--reset"],
      `postgres://nobody@127.0.0.1:${listener.addr.port}/demo`,
    );
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "Cannot reach Postgres at");
  } finally {
    listener.close();
    await accepting;
    for (const connection of held) connection.close();
  }
});

Deno.test("the demo task runs without telemetry export, whose flush at exit can hold the process open", async () => {
  const { tasks } = JSON.parse(
    await Deno.readTextFile(new URL("./deno.json", import.meta.url)),
  );
  assertMatch(tasks.demo.command, /^OTEL_DENO=false /);
});
