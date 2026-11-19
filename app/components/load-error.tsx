import type { ReactNode } from "react";
import { isRouteErrorResponse, useLocation, useRevalidator } from "react-router";

import { SUPPORT_EMAIL } from "../brand.ts";

/** The wait a refused request tells the person: whole seconds for a `Retry-After` of 1 to 3600 seconds, else "shortly". */
export function rateLimitedMessage(retryAfter: string | null | undefined): string {
  const seconds =
    retryAfter !== null && retryAfter !== undefined && /^\d+$/.test(retryAfter.trim())
      ? Number(retryAfter.trim())
      : 0;
  if (seconds < 1 || seconds > 3600) return "Too many requests right now. Try again shortly.";
  return `Too many requests right now. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}

/** What a page says when it could not load, by the status that stopped it. */
export function loadErrorCopy(error: unknown): { title: string; detail: string } {
  const status = isRouteErrorResponse(error) ? error.status : null;
  if (status === 401) {
    return {
      title: "Your session ended",
      detail: "Sign in again to pick up where you left off.",
    };
  }
  if (status === 404) {
    return {
      title: "Page not found",
      detail: "This page may have moved or no longer exists, or you can't see it.",
    };
  }
  if (status === 403) {
    return { title: "Not available", detail: "Your account can't open this page." };
  }
  if (status === 429) {
    const data: unknown = isRouteErrorResponse(error) ? error.data : null;
    const retryAfter =
      typeof data === "object" &&
      data !== null &&
      "retryAfter" in data &&
      typeof data.retryAfter === "string"
        ? data.retryAfter
        : null;
    return { title: "Please wait a moment", detail: rateLimitedMessage(retryAfter) };
  }
  return {
    title: "Something went wrong",
    detail: `This page could not load. Try again, or write to ${SUPPORT_EMAIL} if it keeps happening.`,
  };
}

/**
 * A route's error boundary body: what happened, and a way on. A session that
 * ended while the page was open offers sign-in back to the page; anything else
 * offers to try again.
 */
export function LoadError({ error }: { error: unknown }): ReactNode {
  const { title, detail } = loadErrorCopy(error);
  const revalidator = useRevalidator();
  const location = useLocation();
  const status = isRouteErrorResponse(error) ? error.status : null;
  const here = `${location.pathname.replace(/^[/\\]+/, "/")}${location.search}`;
  return (
    <div role="alert" className="space-y-3 rounded-md border border-border bg-surface p-6">
      <h1 tabIndex={-1} className="text-xl font-semibold focus:outline-none">
        {title}
      </h1>
      <p className="text-ink-muted">{detail}</p>
      {status === 401 ? (
        <a
          href={`/auth/login?return_to=${encodeURIComponent(here)}`}
          className="font-medium text-accent underline underline-offset-2"
        >
          Sign in again
        </a>
      ) : (
        <a
          href={here}
          onClick={(event) => {
            event.preventDefault();
            void revalidator.revalidate();
          }}
          className="font-medium text-accent underline underline-offset-2"
        >
          Try again
        </a>
      )}
      {status === 404 ? (
        <p>
          <a href="/" className="font-medium text-accent underline underline-offset-2">
            Go home
          </a>
        </p>
      ) : null}
    </div>
  );
}
