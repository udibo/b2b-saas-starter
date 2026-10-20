import type { ReactNode } from "react";
import { redirect } from "react-router";

import { APP_NAME, SUPPORT_EMAIL, TAGLINE, pageTitle } from "../brand.ts";
import { Logo } from "../components/logo.tsx";
import { Notice } from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { signInNotice } from "../lib/sign-in-notice.ts";
import type { Route } from "./+types/home";

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle() }, { name: "description", content: TAGLINE }];
}

/**
 * The public landing. A visitor with a session, live or ended, goes on to the
 * workspace with the query intact, so a refused organization switch is
 * explained there.
 */
export function loader({ context, request }: Route.LoaderArgs): { notice: string | null } {
  const url = new URL(request.url);
  const { session, sessionEnded } = context.get(requestContext);
  if (session.isAuthenticated || sessionEnded) throw redirect(`/app/projects${url.search}`);
  return { notice: signInNotice(url.searchParams) };
}

export default function Home({ loaderData }: Route.ComponentProps): ReactNode {
  const { notice } = loaderData;
  return (
    <main id="main" className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-16">
      <Logo />
      {notice ? <Notice tone="danger">{notice}</Notice> : null}
      <section className="space-y-4">
        <h1 className="text-4xl font-semibold tracking-tight">{APP_NAME}</h1>
        <p className="text-lg text-ink-muted">{TAGLINE}</p>
        <p>
          <a
            href="/auth/login"
            className="text-accent-ink inline-flex min-h-10 items-center rounded-md bg-accent px-4 font-medium"
          >
            Sign in
          </a>
        </p>
      </section>
      <footer className="text-sm text-ink-muted">
        Questions? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </footer>
    </main>
  );
}
