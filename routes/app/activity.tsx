import { useAppSettings } from "@/components/app-context.tsx";
import { pageTitle } from "@/brand.ts";
import { LoadError } from "@/components/load-error.tsx";
import { EmptyState, Link, PageHeader, Skeleton } from "@/components/ui.tsx";
import { useResource } from "@/components/use-resource.ts";
import { useWorkspace } from "@/components/workspace-context.tsx";

interface Activity {
  deliveryId: string;
  type: string;
  occurredAt: string;
  organizationId: string | null;
}
function eventName(type: string): string {
  return ({
    "admin.organization.member.added": "A teammate joined",
    "admin.organization.member.removed": "A teammate left",
    "admin.organization.created": "The organization was created",
    "admin.organization.updated": "Organization details changed",
  } as Record<string, string>)[type] ?? "Team membership changed";
}
function relativeTime(value: string): string {
  const minutes = Math.round((new Date(value).getTime() - Date.now()) / 60_000);
  if (!Number.isFinite(minutes)) return "Recently";
  const days = Math.round(minutes / 1440);
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
    Math.abs(minutes) < 60
      ? minutes
      : Math.abs(minutes) < 1440
      ? Math.round(minutes / 60)
      : days,
    Math.abs(minutes) < 60
      ? "minute"
      : Math.abs(minutes) < 1440
      ? "hour"
      : "day",
  );
}
export default function TeamActivity() {
  const { isDevelopment } = useAppSettings();
  const feed = useResource<
    { activity: Activity[]; webhooksConnected: boolean }
  >("/api/activity", "Could not load team activity.");
  const { organizations } = useWorkspace();
  return (
    <>
      <title>{pageTitle("Activity")}</title>
      <PageHeader
        title="Activity"
        description="The latest updates from your teams."
      />
      <section
        aria-busy={feed.loading}
        aria-label="Team activity"
        className="space-y-4"
      >
        {feed.loading ? <Skeleton className="h-32 w-full" /> : null}
        {feed.error
          ? (
            <LoadError
              message={feed.error}
              status={feed.status}
              onRetry={feed.reload}
            />
          )
          : null}
        {feed.data?.activity.length === 0
          ? (
            <EmptyState
              title={isDevelopment && !feed.data.webhooksConnected
                ? "Connect webhooks to see activity"
                : "No activity yet"}
              description={isDevelopment && !feed.data.webhooksConnected
                ? "Complete the activity setup in the README to receive team updates."
                : "Updates will appear here as your team changes."}
              action={isDevelopment && !feed.data.webhooksConnected
                ? (
                  <Link href="https://github.com/udibo/b2b-saas-starter#run-it-against-your-tenant">
                    Setup instructions
                  </Link>
                )
                : <Link href="/app/settings/members">View your team</Link>}
            />
          )
          : null}
        {feed.data?.activity.length
          ? (
            <ul role="list" className="divide-y divide-border">
              {feed.data.activity.map((entry) => (
                <li
                  key={entry.deliveryId}
                  className="flex flex-wrap items-center justify-between gap-3 py-5"
                >
                  <p>
                    {eventName(entry.type)}
                    {entry.organizationId
                      ? ` · ${
                        organizations.data?.organizations.find((organization) =>
                          organization.id === entry.organizationId
                        )?.name ?? "Your organization"
                      }`
                      : ""}
                  </p>
                  <time
                    dateTime={entry.occurredAt}
                    title={new Date(entry.occurredAt).toLocaleString()}
                    className="text-ink-muted"
                  >
                    {relativeTime(entry.occurredAt)}
                  </time>
                </li>
              ))}
            </ul>
          )
          : null}
      </section>
    </>
  );
}
