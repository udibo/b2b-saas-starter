/**
 * The dashboard. Signed out it offers the hosted sign-in; signed in it renders
 * the four things this starter exists to show: the `permissions` claim and the
 * active organization, the organization area it builds from the tenant's own
 * organization API — create, invite, roster, and the switch that re-mints the
 * credential — the projects the claim gates, and the team-activity feed the
 * webhook consumer fills.
 *
 * Its loader runs on the server and in the browser alike, and reads one thing:
 * how the BFF's callback ended when it could not complete a sign-in. That
 * outcome has to render before the session probe resolves, so it sits outside
 * every authenticated branch below.
 *
 * @module
 */

import { useEffect, useState } from "react";
import type { AnyParams, RouteLoaderArgs, RouteProps } from "@udibo/juniper";
import { useOAuth2 } from "@udibo/oauth2/react";

import { pageTitle } from "@/brand.ts";
import {
  Alert,
  Badge,
  Button,
  CardHeader,
  Code,
  EmptyState,
  Input,
  Label,
  Select,
  useAnnounce,
  useNotice,
} from "@/components/ui.tsx";

import { callApi, detailOf, send } from "@/api-client.ts";

/** What the dashboard renders before it knows who is signed in. */
export interface DashboardLoaderData {
  /** The `?organization-switch=` / `?sign-in=` outcome, or `null`. */
  signInOutcome: "organization-switch-unavailable" | "sign-in-failed" | null;
}

export function loader(
  { request }: RouteLoaderArgs<AnyParams, DashboardLoaderData>,
): DashboardLoaderData {
  const params = new URL(request.url).searchParams;
  if (params.get("organization-switch") === "unavailable") {
    return { signInOutcome: "organization-switch-unavailable" };
  }
  if (params.get("sign-in") === "failed") {
    return { signInOutcome: "sign-in-failed" };
  }
  return { signInOutcome: null };
}

interface Organization {
  id: string;
  slug: string;
  name: string;
  roles: string[];
}

interface OrganizationsBody {
  organizations: Organization[];
}

interface Member {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string | null;
  acceptedAt: string | null;
}

interface Project {
  id: string;
  name: string;
  organizationId: string;
  archived: boolean;
}

interface ProjectsBody {
  projects: Project[];
  organizationId: string | null;
  decidedBy: string;
  permissions: string[];
}

const PROJECTS_REFUSED = "You cannot see the project list.";

interface RefusedBody {
  detail: string;
  permissions: string[];
}

interface ActivityEntry {
  deliveryId: string;
  type: string;
  occurredAt: string;
  organizationId: string | null;
}

function CreateOrganization(
  { onCreate }: {
    onCreate: (input: { name: string; slug: string }) => Promise<boolean>;
  },
) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await onCreate({ name: name.trim(), slug: slug.trim() })) {
          setName("");
          setSlug("");
        }
      }}
    >
      <Label className="flex flex-col gap-1">
        Name{" "}
        <Input
          name="name"
          className="w-44"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Label>{" "}
      <Label className="flex flex-col gap-1">
        Handle{" "}
        <Input
          name="slug"
          className="w-44"
          value={slug}
          onChange={(event) => setSlug(event.target.value)}
        />
      </Label>{" "}
      <Button type="submit">Create organization</Button>
    </form>
  );
}

function InviteTeammate(
  { onInvite }: {
    onInvite: (input: { email: string; role: string }) => Promise<boolean>;
  },
) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await onInvite({ email: email.trim(), role })) setEmail("");
      }}
    >
      <Label className="flex flex-col gap-1">
        Email{" "}
        <Input
          name="email"
          type="email"
          className="w-56"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Label>{" "}
      <Label className="flex flex-col gap-1">
        Role{" "}
        <Select
          name="role"
          value={role}
          onChange={(event) => setRole(event.target.value)}
        >
          <option value="member">Member</option>
          <option value="admin">Admin</option>
          <option value="owner">Owner</option>
        </Select>
      </Label>{" "}
      <Button type="submit" variant="outline" size="sm">Invite</Button>
    </form>
  );
}

function Organizations(
  { data, members, onCreate, onInvite, onShowMembers }: {
    data: OrganizationsBody | null;
    members: Record<string, Member[]>;
    onCreate: (input: { name: string; slug: string }) => Promise<boolean>;
    onInvite: (
      organization: Organization,
      input: { email: string; role: string },
    ) => Promise<boolean>;
    onShowMembers: (organization: Organization) => void;
  },
) {
  if (!data) return null;
  return (
    <section className="rounded-lg border border-border bg-surface-raised">
      <CardHeader
        title="Organizations"
        description="Created, grown and read from here, through your tenant's own organization API with the signed-in person's access token. Your tenant decides what each caller may do from their own accepted membership, so these screens are yours to design without holding a credential of your tenant's."
      />
      <div className="space-y-4 px-4 py-4">
        <CreateOrganization onCreate={onCreate} />
        <ul className="divide-y divide-border border-y border-border">
          {data.organizations.map((organization) => (
            <li key={organization.id} className="space-y-3 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm font-semibold">
                  {organization.name}
                </strong>{" "}
                <Code>{organization.roles.join(", ") || "no roles"}</Code>{" "}
                <a
                  className="text-xs font-medium text-accent underline underline-offset-2"
                  href={`/auth/login?organization=${
                    encodeURIComponent(organization.slug)
                  }`}
                >
                  Act in this organization
                </a>
              </div>
              <InviteTeammate
                onInvite={(input) =>
                  onInvite(organization, input)}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  onShowMembers(organization)}
              >
                Show members
              </Button>
              <ul className="space-y-1">
                {(members[organization.id] ?? []).map((member) => (
                  <li
                    key={member.id}
                    className="flex flex-wrap items-center gap-2 text-sm"
                  >
                    {member.name} <Code>{member.role}</Code>{" "}
                    {member.acceptedAt ? "" : "(invited, not yet accepted)"}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-muted">
          An invitee accepts on this app's own <Code>/invitation</Code>{" "}
          landing, which the invitation email opens for them — no link from here
          leaves the product, and none needs to.
        </p>
      </div>
    </section>
  );
}

function Projects(
  { listing, refusal, onArchive }: {
    listing: ProjectsBody | null;
    refusal: RefusedBody | null;
    onArchive: (project: Project) => void;
  },
) {
  const [notice, setNotice] = useNotice();
  return (
    <section className="rounded-lg border border-border bg-surface-raised">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold tracking-tight">Projects</h2>
        <p className="mt-1 text-xs text-ink-muted">
          The list is gated by the <Code>projects:read</Code>{" "}
          permission on your token. Archiving names one organization, so the
          server asks your tenant live instead of trusting the claim.
        </p>
      </div>
      <div className="space-y-3 px-4 py-4">
        {refusal && (
          <Alert variant="danger">
            <strong className="font-semibold">{PROJECTS_REFUSED}</strong>{" "}
            {refusal.detail}
          </Alert>
        )}
        {listing && (
          <>
            <p className="text-xs text-ink-muted">
              Listing decided by{" "}
              <strong className="font-medium text-ink">
                {listing.decidedBy}
              </strong>{" "}
              <Code>{JSON.stringify(listing.permissions)}</Code>, scoped to{" "}
              <Code>
                {listing.organizationId ?? "every organization you belong to"}
              </Code>
            </p>
            {notice && <Alert>{notice}</Alert>}
            <ul className="divide-y divide-border border-y border-border">
              {listing.projects.map((project) => (
                <li
                  key={project.id}
                  className="flex flex-wrap items-center gap-2 py-2 text-sm"
                >
                  {project.name} {project.archived
                    ? <Badge variant="outline">(archived)</Badge>
                    : ""}{" "}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    onClick={async () => {
                      const result = await callApi(
                        `/api/projects/${project.id}/archive`,
                        { method: "POST" },
                      );
                      setNotice(
                        result.status === 200
                          ? `Archived ${project.name}.`
                          : `Cannot archive ${project.name} (${result.status}).`,
                      );
                      if (result.status === 200) onArchive(project);
                    }}
                  >
                    Archive
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function Activity(
  { entries, connected }: {
    entries: ActivityEntry[];
    connected: boolean | null;
  },
) {
  return (
    <section className="rounded-lg border border-border bg-surface-raised">
      <CardHeader
        title="Team activity"
        description="Updates from your team’s organizations."
      />
      <div className="px-4 py-4">
        {entries.length === 0
          ? (
            <EmptyState
              headingLevel={3}
              title={connected === false
                ? "Connect webhooks to see activity"
                : "No activity yet"}
              description="Team updates will appear here."
            />
          )
          : (
            <ul className="divide-y divide-border border-y border-border">
              {entries.map((entry) => (
                <li
                  key={entry.deliveryId}
                  className="flex flex-wrap items-center gap-2 py-2 text-sm"
                >
                  <Code>{entry.type}</Code>{" "}
                  <span className="text-ink-muted">— {entry.occurredAt}</span>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}

function SignInOutcome(
  { outcome }: { outcome: DashboardLoaderData["signInOutcome"] },
) {
  if (!outcome) return null;
  return (
    <Alert variant="danger">
      {outcome === "organization-switch-unavailable"
        ? "That sign-in did not complete: the organization is not available to you. Your tenant refuses one you cannot act in — and every unavailable organization identically — so pick another, or ask an owner to invite you. An expired sign-in link lands here too; either way, signing in again is safe."
        : "That sign-in did not complete. Try again."}
    </Alert>
  );
}

export default function Dashboard(
  { loaderData }: RouteProps<AnyParams, DashboardLoaderData>,
) {
  const { signInOutcome } = loaderData;
  const { isAuthenticated, isLoading, user, login, logout } = useOAuth2();
  const [organizations, setOrganizations] = useState<OrganizationsBody | null>(
    null,
  );
  const [listing, setListing] = useState<ProjectsBody | null>(null);
  const [refusal, setRefusal] = useState<RefusedBody | null>(null);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [webhooksConnected, setWebhooksConnected] = useState<boolean | null>(
    null,
  );
  const [members, setMembers] = useState<Record<string, Member[]>>({});
  const [notice, setNotice] = useNotice();
  const announce = useAnnounce();

  async function reloadOrganizations(): Promise<void> {
    const result = await callApi("/api/organizations");
    if (result.status === 200) {
      setOrganizations(result.body as OrganizationsBody);
    }
  }

  useEffect(() => {
    if (!isAuthenticated) return;
    reloadOrganizations();
    callApi("/api/projects").then((result) => {
      if (result.status === 200) setListing(result.body as ProjectsBody);
      else if (result.status === 403) {
        const refused = result.body as RefusedBody;
        setRefusal(refused);
        announce(`${PROJECTS_REFUSED} ${refused.detail}`);
      }
    });
    callApi("/api/activity").then((result) => {
      if (result.status === 200) {
        const body = result.body as {
          activity: ActivityEntry[];
          webhooksConnected: boolean;
        };
        setActivity(body.activity);
        setWebhooksConnected(body.webhooksConnected);
      }
    });
  }, [isAuthenticated]);

  if (isLoading) {
    return (
      <>
        <title>{pageTitle("Dashboard")}</title>
        <SignInOutcome outcome={signInOutcome} />
        <p className="text-sm text-ink-muted">Loading…</p>
      </>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <title>{pageTitle("Dashboard")}</title>
        <SignInOutcome outcome={signInOutcome} />
        <p className="text-sm text-ink-muted">You are not signed in.</p>
        <Button type="button" onClick={() => login()}>
          Sign in
        </Button>
      </>
    );
  }

  const permissions = Array.isArray(user?.permissions)
    ? user.permissions as string[]
    : [];
  const organizationSlug = typeof user?.organizationSlug === "string"
    ? user.organizationSlug
    : null;
  return (
    <>
      <title>{pageTitle("Dashboard")}</title>
      <SignInOutcome outcome={signInOutcome} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        Signed in as{" "}
        <strong className="font-semibold">
          {String(user?.username ?? user?.sub ?? "")}
        </strong>{" "}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto"
          onClick={() => logout()}
        >
          Sign out
        </Button>
      </div>
      <p className="text-xs text-ink-muted">
        Active organization <Code>{organizationSlug ?? "no organization"}</Code>
        ; permissions claim <Code>{JSON.stringify(permissions)}</Code>
      </p>
      {notice && <Alert>{notice}</Alert>}
      <Organizations
        data={organizations}
        members={members}
        onCreate={async (input) => {
          const result = await send("/api/organizations", input);
          setNotice(
            result.status === 201
              ? `Created ${input.name}. You are its owner.`
              : detailOf(result.body, "Could not create that organization."),
          );
          if (result.status !== 201) return false;
          await reloadOrganizations();
          return true;
        }}
        onInvite={async (organization, input) => {
          const result = await send(
            `/api/organizations/${organization.id}/invitations`,
            input,
          );
          setNotice(
            result.status === 201
              ? `Invited ${input.email} to ${organization.name}. They join once they accept.`
              : detailOf(result.body, "Could not send that invitation."),
          );
          return result.status === 201;
        }}
        onShowMembers={async (organization) => {
          const result = await callApi(
            `/api/organizations/${organization.id}/members`,
          );
          if (result.status === 200) {
            setMembers((current) => ({
              ...current,
              [organization.id]: (result.body as { members: Member[] }).members,
            }));
          } else {
            setNotice(detailOf(result.body, "Could not read that roster."));
          }
        }}
      />
      <Projects
        listing={listing}
        refusal={refusal}
        onArchive={(archived) =>
          setListing((current) =>
            current === null ? current : {
              ...current,
              projects: current.projects.map((project) =>
                project.id === archived.id
                  ? { ...project, archived: true }
                  : project
              ),
            }
          )}
      />
      <Activity entries={activity} connected={webhooksConnected} />
    </>
  );
}
