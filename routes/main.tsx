import type { ReactNode } from "react";
import { Outlet } from "react-router";
import type { AnyParams, ErrorBoundaryProps, RouteProps } from "@udibo/juniper";
import { OAuth2Provider } from "@udibo/oauth2/react";
import { APP_NAME, pageTitle, SUPPORT_EMAIL } from "@/brand.ts";
import { AppContext, type AppSettings } from "@/components/app-context.tsx";
import { Logo } from "@/components/logo.tsx";
import {
  Alert,
  Button,
  LiveRegion,
  PageHeader,
  SkipLink,
} from "@/components/ui.tsx";
import { browserClient } from "@/oauth2/browser-client.ts";

function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width,initial-scale=1.0" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="stylesheet" href="/build/main.css" precedence="default" />
      <SkipLink />
      <div className="isolate flex min-h-dvh flex-col antialiased">
        <header className="border-b border-border">
          <div className="mx-auto flex w-full max-w-7xl items-center gap-3 px-6 py-4">
            <a
              href="/"
              aria-label="Homepage"
              className="flex min-w-0 items-center gap-3 rounded-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Logo className="size-6 shrink-0 text-accent" />
              <span className="break-words">{APP_NAME}</span>
            </a>
          </div>
        </header>
        <div className="flex flex-1 flex-col">{children}</div>
        <footer className="border-t border-border px-6 py-5 text-base text-ink-muted sm:text-sm">
          <div className="mx-auto max-w-7xl">
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Contact support
            </a>
          </div>
        </footer>
      </div>
    </>
  );
}

export default function Main(
  { loaderData }: RouteProps<AnyParams, AppSettings>,
) {
  return (
    <AppContext.Provider value={loaderData}>
      <OAuth2Provider
        client={browserClient}
        initialState={loaderData.hasSession
          ? undefined
          : { isAuthenticated: false, isLoading: false, user: null }}
      >
        <LiveRegion>
          <Layout>
            <Outlet />
          </Layout>
        </LiveRegion>
      </OAuth2Provider>
    </AppContext.Provider>
  );
}

export function ErrorBoundary(
  { error, loaderData, resetErrorBoundary }: ErrorBoundaryProps<
    AnyParams,
    AppSettings
  >,
) {
  return (
    <Layout>
      <main
        id="main"
        className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-12"
      >
        <title>{pageTitle("Something went wrong")}</title>
        <PageHeader
          title="Something went wrong"
          description="Please try again. If the problem continues, contact support."
        />
        <div>
          <Button type="button" onClick={resetErrorBoundary}>Try again</Button>
        </div>
        {loaderData?.isDevelopment && error instanceof Error
          ? <Alert variant="danger">{error.message}</Alert>
          : null}
      </main>
    </Layout>
  );
}
