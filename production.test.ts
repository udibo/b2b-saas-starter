import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { toFileUrl } from "@std/path";

async function stop(child: Deno.ChildProcess): Promise<void> {
  if (Deno.build.os === "windows") {
    await new Deno.Command("taskkill", {
      args: ["/PID", String(child.pid), "/T", "/F"],
      stdout: "null",
      stderr: "null",
    }).output();
  } else {
    try {
      child.kill("SIGTERM");
    } catch (error) {
      if (
        !(error instanceof Deno.errors.NotFound) &&
        !(error instanceof TypeError)
      ) throw error;
    }
  }
}

Deno.test("production startup hides server errors and serves a tenant-independent health check", async () => {
  const fixture = await Deno.makeTempDir({ prefix: "b2b-production-" });
  const source = new URL("./", import.meta.url);
  const config = JSON.parse(
    await Deno.readTextFile(new URL("deno.json", source)),
  );
  config.imports["@/"] = source.href;
  config.nodeModulesDir = "auto";
  config.minimumDependencyAge = { age: "P3D", exclude: ["jsr:@udibo/*"] };
  let child: Deno.ChildProcess | undefined;
  let logs: Promise<void> | undefined;
  let tenantCalls = 0;
  const tenant = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    () => {
      tenantCalls++;
      return new Response("Unexpected tenant call", { status: 500 });
    },
  );
  const marker = "private-database-connection-detail";
  const outboundMarker = "production-app-made-an-outbound-request";
  try {
    await Deno.writeTextFile(`${fixture}/deno.json`, JSON.stringify(config));
    await Deno.writeTextFile(
      `${fixture}/.env`,
      "APP_ENV=development\nNODE_ENV=development\nB2B_TEST_ENV_FILE_SENTINEL=loaded\n",
    );
    await Deno.writeTextFile(
      `${fixture}/.env.local`,
      "B2B_TEST_LOCAL_ENV_FILE_SENTINEL=loaded\n",
    );
    await Deno.writeTextFile(
      `${fixture}/guard.ts`,
      `
      if (Deno.env.get("B2B_TEST_ENV_FILE_SENTINEL") || Deno.env.get("B2B_TEST_LOCAL_ENV_FILE_SENTINEL")) {
        throw new Error("Production startup loaded an env file");
      }
      globalThis.fetch = (input) => {
        console.error("${outboundMarker}", String(input instanceof Request ? input.url : input));
        return Promise.reject(new Error("${outboundMarker}"));
      };
    `,
    );
    await Deno.writeTextFile(
      `${fixture}/main.ts`,
      `
      import "./guard.ts";
      import { createServer } from "@udibo/juniper/server";
      import { client } from "${new URL("main.tsx", source).href}";
      import * as root from "${new URL("routes/main.ts", source).href}";
      import * as index from "${new URL("routes/index.ts", source).href}";
      import * as api from "${new URL("routes/api/main.ts", source).href}";
      import * as app from "${new URL("routes/app/main.ts", source).href}";
      import * as appIndex from "${
        new URL("routes/app/index.ts", source).href
      }";
      import * as settingsIndex from "${
        new URL("routes/app/settings/index.ts", source).href
      }";
      import * as auth from "${new URL("routes/auth/main.ts", source).href}";
      import * as health from "${new URL("routes/healthz.ts", source).href}";
      import * as invitation from "${
        new URL("routes/invitation.ts", source).href
      }";
      import * as webhooks from "${
        new URL("routes/webhooks/main.ts", source).href
      }";
      const server = createServer("${
        new URL("main.ts", source).href
      }", client, {
        path: "/",
        main: { ...root, loader() { throw new Error("${marker}"); } },
        index,
        children: [
          { path: "api", main: api },
          {
            path: "app",
            main: app,
            index: appIndex,
            children: [
              { path: "organizations" },
              { path: "projects" },
              { path: "settings", index: settingsIndex },
            ],
          },
          { path: "auth", main: auth },
          { path: "healthz", main: health },
          { path: "invitation", main: invitation },
          { path: "webhooks", main: webhooks },
        ],
      });
      Deno.serve(server.fetch);
    `,
    );
    const env = Deno.env.toObject();
    delete env.APP_ENV;
    delete env.NODE_ENV;
    delete env.B2B_TEST_ENV_FILE_SENTINEL;
    delete env.B2B_TEST_LOCAL_ENV_FILE_SENTINEL;
    Object.assign(env, {
      APP_ORIGIN: "http://127.0.0.1:1",
      UDIBO_ISSUER: `http://127.0.0.1:${tenant.addr.port}`,
      UDIBO_CLIENT_ID: "production-test",
      UDIBO_CLIENT_SECRET: "production-test-secret",
      UDIBO_WEBHOOK_SECRET: "whsec_cHJvZHVjdGlvbi10ZXN0",
      SESSION_SECRET: "production-test-session-secret-of-32-bytes-or-more",
      DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
      DENO_SERVE_ADDRESS: "tcp:127.0.0.1:0",
      OTEL_DENO: "false",
    });
    child = new Deno.Command(Deno.execPath(), {
      args: ["task", "--config", `${fixture}/deno.json`, "serve:prod"],
      cwd: fixture,
      clearEnv: true,
      env,
      stdout: "null",
      stderr: "piped",
    }).spawn();
    const ready = Promise.withResolvers<string>();
    let diagnostic = "";
    logs = (async () => {
      for await (
        const chunk of child!.stderr.pipeThrough(new TextDecoderStream())
      ) {
        diagnostic += chunk;
        const match = diagnostic.match(
          /Listening on (http:\/\/127\.0\.0\.1:\d+)\//,
        );
        if (match) ready.resolve(match[1]);
      }
      ready.reject(
        new Error(`Production task exited before listening: ${diagnostic}`),
      );
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const origin = await Promise.race([
      ready.promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new Error(`Production startup timed out: ${diagnostic}`)),
          60_000,
        );
      }),
    ]).finally(() => clearTimeout(timer));
    const health = await fetch(`${origin}/healthz`, {
      headers: { host: "unrelated.example" },
    });
    assertEquals(health.status, 200);
    assertEquals(await health.text(), "ok");
    assertEquals(tenantCalls, 0);
    const response = await fetch(origin);
    const body = await response.text();
    assertEquals(response.status, 500);
    assertStringIncludes(body, "Something went wrong");
    assertFalse(body.includes(marker));
    assertFalse(body.includes(toFileUrl(fixture).href));
    await stop(child);
    await child.status;
    await logs;
    assertFalse(
      diagnostic.includes(outboundMarker),
      `Serving the error page made an outbound request: ${diagnostic}`,
    );
  } finally {
    if (child) {
      await stop(child);
      await child.status;
      await logs;
    }
    await tenant.shutdown();
    await Deno.remove(fixture, { recursive: true });
  }
});
