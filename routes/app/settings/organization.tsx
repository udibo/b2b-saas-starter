import { pageTitle } from "@/brand.ts";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import { Link, PageHeader } from "@/components/ui.tsx";
import { useWorkspace } from "@/components/workspace-context.tsx";
export default function OrganizationSettings() {
  const { active } = useWorkspace();
  return (
    <>
      <title>{pageTitle("Organization settings")}</title>
      <PageHeader
        title="Organization settings"
        description="Your current team workspace."
      />
      {active
        ? (
          <>
            <dl className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-1">
                <dt className="font-medium">Name</dt>
                <dd className="break-words text-ink-muted">{active.name}</dd>
              </div>
              <div className="space-y-1">
                <dt className="font-medium">Handle</dt>
                <dd className="break-words text-ink-muted">{active.slug}</dd>
              </div>
            </dl>
            <p>
              <Link href="/app/settings/members">Manage members</Link>
            </p>
          </>
        )
        : <OrganizationPicker />}
    </>
  );
}
