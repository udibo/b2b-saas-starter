import { EmptyState, Link, Skeleton } from "@/components/ui.tsx";
import { LoadError } from "@/components/load-error.tsx";
import { useWorkspace } from "@/components/workspace-context.tsx";

export function OrganizationPicker() {
  const { organizations } = useWorkspace();
  if (organizations.loading) {
    return (
      <div aria-busy="true" aria-label="Loading organizations">
        <Skeleton className="h-24 w-full" />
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
  if (!organizations.data?.organizations.length) {
    return (
      <EmptyState
        title="Start with your team"
        description="Create an organization to bring your projects and teammates together."
        action={<Link href="/app/organizations/new">Create organization</Link>}
      />
    );
  }
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">Choose an organization</h2>
      <ul role="list" className="divide-y divide-border">
        {organizations.data.organizations.map((organization) => (
          <li key={organization.id} className="py-4">
            <a
              href={`/auth/login?organization=${
                encodeURIComponent(organization.slug)
              }`}
              className="font-medium text-accent underline underline-offset-2"
            >
              {organization.name}
            </a>
          </li>
        ))}
      </ul>
      <p>
        <Link href="/app/organizations/new">Create another organization</Link>
      </p>
    </section>
  );
}
