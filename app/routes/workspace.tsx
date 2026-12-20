import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation, useRouteLoaderData } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import { Logo } from "../components/logo.tsx";
import { Notice, PendingIndicator } from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { callApi, expectOk, signInRedirect } from "../lib/api.server.ts";
import { signInNotice } from "../lib/sign-in-notice.ts";
import type { Route } from "./+types/workspace";

/** An organization the signed-in person belongs to. */
export interface WorkspaceOrganization {
  id: string;
  slug: string;
  name: string;
  roles: string[];
  stepUpRequired?: boolean;
}

/** What every page inside the workspace can read about who is signed in and where. */
export interface WorkspaceData {
  ended: false;
  name: string;
  organizations: WorkspaceOrganization[];
  activeOrganization: WorkspaceOrganization | null;
  /** Why the sign-in that brought the person here did not complete, if it did not. */
  notice: string | null;
  /** Whether someone from support is signed in as the person, rather than the person. */
  supportSession: boolean;
}

/** The workspace layout's loader data, for its child pages. */
export function useWorkspace(): WorkspaceData {
  const data = useRouteLoaderData<WorkspaceData | { ended: true }>("routes/workspace");
  if (!data || data.ended) throw new Error("useWorkspace is for pages inside the workspace.");
  return data;
}

/** The link that signs in again, acting in `organization`, and lands on `returnTo`. */
export function actInHref(organization: string, returnTo = "/app/projects", fresh = false): string {
  const params = new URLSearchParams({ organization, return_to: returnTo });
  if (fresh) params.set("prompt", "login");
  return `/auth/login?${params}`;
}

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Workspace") }];
}

export async function loader({
  context,
  request,
}: Route.LoaderArgs): Promise<WorkspaceData | { ended: true }> {
  const { session, sessionEnded } = context.get(requestContext);
  if (!session.isAuthenticated || !session.user) {
    if (sessionEnded) return { ended: true };
    throw signInRedirect(request);
  }
  const { organizations, activeOrganizationId } = expectOk(
    request,
    await callApi<{ organizations: WorkspaceOrganization[]; activeOrganizationId: string | null }>(
      request,
      context,
      "/api/organizations",
    ),
  );
  return {
    ended: false,
    name: session.user.name ?? "Your account",
    notice: signInNotice(new URL(request.url).searchParams),
    supportSession: session.actor !== undefined,
    organizations,
    activeOrganization:
      organizations.find((organization) => organization.id === activeOrganizationId) ?? null,
  };
}

function SessionEnded(): ReactNode {
  const { pathname, search } = useLocation();
  return (
    <main id="main" className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-16">
      <Logo />
      <h1 className="text-2xl font-semibold">Your session ended</h1>
      <p className="text-ink-muted">Sign in again to pick up where you left off.</p>
      <p>
        <a
          href={`/auth/login?return_to=${encodeURIComponent(`${pathname}${search}`)}`}
          className="font-medium text-accent underline underline-offset-2"
        >
          Sign in again
        </a>
      </p>
    </main>
  );
}

const NAV = [
  { to: "/app/projects", label: "Projects" },
  { to: "/app/activity", label: "Activity" },
  { to: "/app/settings", label: "Settings" },
];

function OrganizationSwitcher({ data }: { data: WorkspaceData }): ReactNode {
  return (
    <nav aria-label="Organizations" className="space-y-2">
      <h2 className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
        Organizations
      </h2>
      <ul className="space-y-1">
        {data.organizations.map((organization) => {
          const active = organization.id === data.activeOrganization?.id;
          return (
            <li key={organization.id}>
              <a
                href={actInHref(organization.slug, "/app/projects", organization.stepUpRequired)}
                aria-current={active ? "true" : undefined}
                className={`block rounded-md px-3 py-2 text-sm ${active ? "bg-accent/10 font-semibold text-accent" : "hover:bg-canvas"}`}
              >
                {organization.name}
                {organization.stepUpRequired ? " (sign in again)" : ""}
              </a>
            </li>
          );
        })}
        <li>
          <NavLink
            to="/app/organizations/new"
            className="block rounded-md px-3 py-2 text-sm text-accent"
          >
            New organization
          </NavLink>
        </li>
      </ul>
    </nav>
  );
}

export default function Workspace({ loaderData }: Route.ComponentProps): ReactNode {
  if (loaderData.ended) return <SessionEnded />;
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="space-y-6 border-b border-border bg-surface p-4 md:w-64 md:border-r md:border-b-0">
        <a href="/app/projects">
          <Logo />
        </a>
        <nav aria-label="Workspace">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  className={({ isActive }) =>
                    `block rounded-md px-3 py-2 text-sm ${isActive ? "bg-accent/10 font-semibold text-accent" : "hover:bg-canvas"}`
                  }
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <OrganizationSwitcher data={loaderData} />
        <div className="space-y-1 text-sm">
          <p className="font-medium">{loaderData.name}</p>
          <a href="/auth/logout" className="text-accent underline underline-offset-2">
            Sign out
          </a>
        </div>
      </aside>
      <main id="main" className="mx-auto w-full max-w-5xl min-w-0 flex-1 space-y-6 p-5 md:p-10">
        <PendingIndicator />
        {loaderData.supportSession ? (
          <Notice>
            Support session: you are signed in as {loaderData.name}, with their permission. It ends
            when your support session does.
          </Notice>
        ) : null}
        {loaderData.notice ? <Notice tone="danger">{loaderData.notice}</Notice> : null}
        <Outlet />
      </main>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return (
    <main id="main" className="mx-auto max-w-2xl p-8">
      <LoadError error={error} />
    </main>
  );
}
