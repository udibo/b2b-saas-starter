import { SignInLink } from "@/components/sign-in-link.tsx";
import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { useOAuth2 } from "@udibo/oauth2/react";
import { APP_NAME, pageTitle } from "@/brand.ts";
import { Logo } from "@/components/logo.tsx";
import { OrgSwitcher } from "@/components/org-switcher.tsx";
import { UserMenu } from "@/components/user-menu.tsx";
import { SignInOutcome } from "@/components/sign-in-outcome.tsx";
import { useResource } from "@/components/use-resource.ts";
import {
  type Organization,
  WorkspaceContext,
} from "@/components/workspace-context.tsx";
import { Button, Dialog, PageHeader, Skeleton } from "@/components/ui.tsx";

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Primary">
      <ul role="list" className="flex flex-col gap-1">
        {[
          ["/app/projects", "Projects"],
          ["/app/activity", "Activity"],
          ["/app/settings", "Settings"],
        ].map(([href, label]) => (
          <li key={href}>
            <NavLink
              to={href}
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex min-h-11 items-center rounded-md px-3 py-2 font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                  isActive
                    ? "bg-border/40 text-ink"
                    : "text-ink-muted hover:bg-border/20 hover:text-ink"
                }`}
            >
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function AppShell() {
  const { isAuthenticated, isLoading, user } = useOAuth2();
  const { search } = useLocation();
  const organizations = useResource<{ organizations: Organization[] }>(
    isAuthenticated ? "/api/organizations" : null,
    "Could not load your organizations.",
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const active =
    organizations.data?.organizations.find((organization) =>
      organization.id === user?.organizationId
    ) ?? null;
  if (isLoading || !isAuthenticated) {
    return (
      <main
        id="main"
        className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-12"
        aria-busy={isLoading}
      >
        <title>
          {pageTitle(isLoading ? "Opening workspace" : "Session ended")}
        </title>
        <PageHeader
          title={isLoading ? "Opening your workspace" : "Your session ended"}
        />
        <SignInOutcome search={search} />
        {isLoading ? <Skeleton className="h-24 w-full" /> : (
          <p>
            <SignInLink className="font-medium text-accent underline underline-offset-2" />
            {" "}
            to continue.
          </p>
        )}
      </main>
    );
  }
  return (
    <WorkspaceContext.Provider
      value={{
        organizations,
        active,
        userId: typeof user?.sub === "string" ? user.sub : null,
      }}
    >
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col md:flex-row">
        <aside className="flex w-64 shrink-0 flex-col gap-6 border-r border-border p-6 max-md:hidden">
          <a href="/" className="flex items-center gap-2 font-semibold">
            <Logo className="size-5 shrink-0 text-accent" />
            <span className="min-w-0 break-words">{APP_NAME}</span>
          </a>
          <OrgSwitcher />
          <Navigation />
          <UserMenu />
        </aside>
        <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-3 md:hidden">
          <OrgSwitcher />
          <Button
            type="button"
            variant="outline"
            onClick={() => setMenuOpen(true)}
            aria-expanded={menuOpen}
          >
            Menu
          </Button>
        </div>
        <Dialog
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          title="Navigation"
          cancelLabel="Close"
        >
          <div className="flex flex-col gap-6">
            <Navigation onNavigate={() => setMenuOpen(false)} />
            <UserMenu />
          </div>
        </Dialog>
        <main
          id="main"
          className="flex min-w-0 flex-1 flex-col gap-6 px-6 py-8 md:px-10"
        >
          <SignInOutcome search={search} />
          <Outlet />
        </main>
      </div>
    </WorkspaceContext.Provider>
  );
}
