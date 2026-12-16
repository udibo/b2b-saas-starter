import type { ReactNode } from "react";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import { EmptyState, Notice, PageHeader } from "../components/ui.tsx";
import { callApi, expectOk } from "../lib/api.server.ts";
import type { Route } from "./+types/activity";
import { useWorkspace } from "./workspace.tsx";

interface ActivityEntry {
  deliveryId: string;
  type: string;
  occurredAt: string;
  organizationId: string | null;
}

const EVENT_NAMES: Record<string, string> = {
  "admin.organization.create": "Organization created",
  "admin.organization.update": "Organization updated",
  "admin.organization.delete": "Organization deleted",
  "admin.organization.invitation.created": "Invitation sent",
  "admin.organization.invitation.revoked": "Invitation withdrawn",
  "admin.organization.invitation.declined": "Invitation declined",
  "admin.organization.member.invited": "Member invited",
  "admin.organization.member.accepted": "Member joined",
  "admin.organization.member.revoked": "Member removed",
  "admin.organization.member.role_changed": "Member role changed",
  "admin.organization.member.declined": "Invitation declined",
  "admin.organization.role.create": "Role created",
  "admin.organization.role.update": "Role updated",
  "admin.organization.role.delete": "Role deleted",
  "webhook.test": "Test delivery",
};

/** How the feed names an event type. */
export function describeEvent(type: string): string {
  return EVENT_NAMES[type] ?? "Organization changed";
}

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Activity") }];
}

export async function loader({
  context,
  request,
}: Route.LoaderArgs): Promise<{ webhooksConnected: boolean; activity: ActivityEntry[] }> {
  return expectOk(
    request,
    await callApi<{ webhooksConnected: boolean; activity: ActivityEntry[] }>(
      request,
      context,
      "/api/activity",
    ),
  );
}

export default function Activity({ loaderData }: Route.ComponentProps): ReactNode {
  const workspace = useWorkspace();
  const organizationLabels = new Map(
    workspace.organizations.map(({ id, name }) => [id, `${name} · `]),
  );
  const { activity, webhooksConnected } = loaderData;
  return (
    <>
      <PageHeader title="Activity" description="What changed in your organizations." />
      {!webhooksConnected ? (
        <Notice>
          Activity is not connected yet. Add the signing secret from your webhook settings to see
          changes here.
        </Notice>
      ) : null}
      {activity.length === 0 ? (
        <EmptyState
          title="No activity yet"
          description="Changes to your organizations will appear here."
        />
      ) : (
        <ol className="divide-y divide-border rounded-md border border-border bg-surface">
          {activity.map((entry) => (
            <li key={entry.deliveryId} className="flex flex-wrap justify-between gap-2 p-4">
              <span className="font-medium">{describeEvent(entry.type)}</span>
              <span className="text-sm text-ink-muted">
                {entry.organizationId && organizationLabels.get(entry.organizationId)}
                <time dateTime={entry.occurredAt}>{new Date(entry.occurredAt).toUTCString()}</time>
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
