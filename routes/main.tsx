/**
 * Root layout. Wraps the app in `<OAuth2Provider>` so any route can call
 * `useOAuth2()`, and in `<LiveRegion>` so any route can announce an outcome
 * with `useAnnounce()`. The provider is given the same-origin BFF client; with
 * no `initialState` it probes `GET /auth/session` on mount to learn who is
 * signed in. Each page renders its own `<title>` through `pageTitle`.
 *
 * @module
 */

import type { ReactNode } from "react";
import { Outlet } from "react-router";
import type { ErrorBoundaryProps } from "@udibo/juniper";
import { OAuth2Provider } from "@udibo/oauth2/react";

import { APP_NAME, pageTitle } from "@/brand.ts";
import { Logo } from "@/components/logo.tsx";
import { Alert, LiveRegion } from "@/components/ui.tsx";
import { browserClient } from "@/oauth2/browser-client.ts";

function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width,initial-scale=1.0" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="stylesheet" href="/build/main.css" precedence="default" />
      <div className="min-h-screen">
        <header className="border-b border-border">
          <div className="mx-auto flex max-w-4xl items-center gap-2 px-6 py-4">
            <Logo className="size-6 shrink-0 text-accent" />
            <h1 className="text-base font-semibold tracking-tight">
              {APP_NAME}
            </h1>
          </div>
        </header>
        <main className="mx-auto max-w-4xl space-y-8 px-6 py-8">
          {children}
        </main>
      </div>
    </>
  );
}

export default function Main() {
  return (
    <OAuth2Provider client={browserClient}>
      <LiveRegion>
        <Layout>
          <Outlet />
        </Layout>
      </LiveRegion>
    </OAuth2Provider>
  );
}

export function ErrorBoundary({ error }: ErrorBoundaryProps) {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error
    ? error.message
    : "An unexpected error occurred.";
  return (
    <Layout>
      <title>{pageTitle("Error")}</title>
      <Alert variant="danger">
        <strong className="font-semibold">{name}</strong>
        <p className="mt-1">{message}</p>
      </Alert>
    </Layout>
  );
}
