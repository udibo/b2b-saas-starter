import { describe, expect, it } from "vitest";

import { routeContext } from "../test/route-context.ts";
import App, { links, meta, middleware } from "./root.tsx";

function metaArgs(error: unknown): Parameters<typeof meta>[0] {
  return { error } as unknown as Parameters<typeof meta>[0];
}

describe("root", () => {
  it("relays the API's cookies onto the response and marks it as one person's", async () => {
    const { context, setCookies } = routeContext(() => ({ status: 200 }));
    setCookies.push("oauth2_session=; Max-Age=0; Path=/");
    const [relay] = middleware;
    const response = await relay?.(
      {
        context,
        request: new Request("http://localhost:8007/"),
        params: {},
        url: new URL("http://localhost:8007/"),
        pattern: "/",
      },
      () => Promise.resolve(new Response("page")),
    );
    expect(response?.headers.get("set-cookie")).toBe("oauth2_session=; Max-Age=0; Path=/");
    expect(response?.headers.get("cache-control")).toBe("private, no-store");
  });

  it("names the product and its icon", () => {
    expect(meta(metaArgs(undefined))).toEqual([{ title: "B2B SaaS starter" }]);
    expect(links()).toEqual([{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }]);
    expect(App).toBeTypeOf("function");
  });

  it("titles an error page by what stopped it, so a missing page never shares the landing's title", () => {
    const status = (code: number) => ({
      status: code,
      statusText: "",
      internal: false,
      data: null,
    });
    expect(meta(metaArgs(status(404)))).toEqual([{ title: "Page not found · B2B SaaS starter" }]);
    expect(meta(metaArgs(status(403)))).toEqual([{ title: "Not available · B2B SaaS starter" }]);
    expect(meta(metaArgs(new Error("boom")))).toEqual([
      { title: "Something went wrong · B2B SaaS starter" },
    ]);
  });
});
