import { useWorkspace } from "@/components/workspace-context.tsx";
import { Menu, MenuLink, Skeleton } from "@/components/ui.tsx";
import { LoadError } from "@/components/load-error.tsx";

export function OrgSwitcher() {
  const { organizations, active } = useWorkspace();
  if (organizations.loading) {
    return (
      <div aria-busy="true" aria-label="Loading organizations">
        <Skeleton className="h-9 w-full" />
      </div>
    );
  }
  if (organizations.error) {
    return (
      <LoadError
        message={organizations.error}
        status={organizations.status}
        onRetry={organizations.reload}
      />
    );
  }
  return (
    <Menu
      label={active?.name ?? "Choose organization"}
      aria-label="Switch organization"
      align="start"
    >
      {organizations.data?.organizations.map((organization) => (
        <MenuLink
          key={organization.id}
          reloadDocument
          href={`/auth/login?organization=${
            encodeURIComponent(organization.slug)
          }`}
          aria-current={organization.id === active?.id ? "true" : undefined}
        >
          <span className="min-w-0 break-words">{organization.name}</span>
          {organization.id === active?.id
            ? <span aria-hidden="true">✓</span>
            : null}
        </MenuLink>
      ))}
      <MenuLink href="/app/organizations/new">Create organization</MenuLink>
    </Menu>
  );
}
