import type { ReactNode } from "react";
import { Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import type { MiddlewareFunction } from "react-router";

import type { Route } from "./+types/root";
import { pageTitle } from "./brand.ts";
import { LoadError, loadErrorCopy } from "./components/load-error.tsx";
import { FocusOnNavigate, LiveRegion, SkipLink } from "./components/ui.tsx";
import { requestContext } from "./context.ts";

import "./app.css";

/**
 * Relays the API's `Set-Cookie` lines and a 429's `Retry-After` onto the response, and marks it
 * as one person's: every page may carry the signed-in state.
 */
export const middleware: MiddlewareFunction<Response>[] = [
  async ({ context }, next) => {
    const response = await next();
    const { setCookies, retryAfter } = context.get(requestContext);
    for (const cookie of setCookies) {
      response.headers.append("set-cookie", cookie);
    }
    if (response.status === 429 && retryAfter !== undefined) {
      response.headers.set("Retry-After", retryAfter);
    }
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  },
];

export function links(): Route.LinkDescriptors {
  return [{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }];
}

export function meta({ error }: Route.MetaArgs): Route.MetaDescriptors {
  return [{ title: error === undefined ? pageTitle() : pageTitle(loadErrorCopy(error).title) }];
}

export function Layout({ children }: { children: ReactNode }): ReactNode {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="min-h-dvh font-sans antialiased">
        <SkipLink />
        <LiveRegion>{children}</LiveRegion>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App(): ReactNode {
  return (
    <>
      <FocusOnNavigate />
      <Outlet />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return (
    <main id="main" className="mx-auto max-w-2xl p-8">
      <LoadError error={error} />
    </main>
  );
}
