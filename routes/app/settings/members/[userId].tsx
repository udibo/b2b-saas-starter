import { useEffect, useId, useRef, useState } from "react";
import type { RouteProps } from "@udibo/juniper";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import { LoadError } from "@/components/load-error.tsx";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import {
  Alert,
  Breadcrumb,
  Button,
  Dialog,
  EmptyState,
  Field,
  Link,
  PageHeader,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useAnnounce,
} from "@/components/ui.tsx";
import { useResource } from "@/components/use-resource.ts";
import { useWorkspace } from "@/components/workspace-context.tsx";

/** One role a member holds in the active organization, as the API lists it. */
export interface HeldRole {
  id: string | null;
  builtInRole: string | null;
  name: string;
}

/** One role the active organization's managers may hand out. */
export interface RoleOption {
  id?: string;
  slug: string;
  name: string;
}

interface Member {
  userId: string;
  name: string;
}

const SESSION_ENDED = "Your session ended. Sign in again to continue.";
const MEMBERS_PATH = "/app/settings/members";

function revokeKey(role: HeldRole): string {
  return role.id ?? role.builtInRole ?? "";
}

export default function MemberAccess(
  { params }: RouteProps<{ userId: string }>,
) {
  return <MemberAccessView key={params.userId} userId={params.userId} />;
}

export function MemberAccessView({ userId }: { userId: string }) {
  const { callApi, send } = useApiClient();
  const { active, organizations } = useWorkspace();
  const canManage =
    active?.roles.some((role) => role === "owner" || role === "admin") ?? false;
  const organizationPath = active && canManage
    ? `/api/organizations/${encodeURIComponent(active.id)}`
    : null;
  const memberPath = organizationPath
    ? `${organizationPath}/members/${encodeURIComponent(userId)}`
    : null;
  const roster = useResource<{ members: Member[] }>(
    organizationPath ? `${organizationPath}/members` : null,
    "Could not load this member.",
  );
  const held = useResource<{ roles: HeldRole[] }>(
    memberPath ? `${memberPath}/roles` : null,
    "Could not load this member's roles.",
  );
  const options = useResource<{ roles: RoleOption[] }>(
    organizationPath ? `${organizationPath}/member-roles` : null,
    "Could not load the roles you can grant.",
  );
  const [chosen, setChosen] = useState("");
  const [notice, setNotice] = useState<
    { message: string; refused: boolean } | null
  >(null);
  const [pending, setPending] = useState(false);
  const [revoking, setRevoking] = useState<HeldRole | null>(null);
  const [focusHeading, setFocusHeading] = useState(false);
  const busy = useRef(false);
  const pageHeading = useRef<HTMLDivElement>(null);
  const pageHeadingFocused = useRef(false);
  const rolesHeading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const grantHeadingId = useId();
  const announce = useAnnounce();
  const loading = roster.loading || held.loading || options.loading;
  function focusPageHeading(): void {
    const title = pageHeading.current?.querySelector("h1");
    if (title) {
      title.tabIndex = -1;
      title.focus();
    }
  }
  useEffect(() => {
    if (!focusHeading || loading) return;
    if (rolesHeading.current) rolesHeading.current.focus();
    else focusPageHeading();
    setFocusHeading(false);
  }, [focusHeading, loading]);

  const member = roster.data?.members.find((entry) => entry.userId === userId);
  const name = member?.name ?? "This member";
  const notFound = held.status === 404 ||
    (roster.data !== null && member === undefined);
  const loadError = roster.error
    ? roster
    : held.error
    ? held
    : options.error
    ? options
    : null;
  const roles = held.data?.roles ?? [];
  const heldIds = new Set(roles.map((role) => role.id));
  const grantable = (options.data?.roles ?? []).filter((
    role,
  ): role is RoleOption & { id: string } =>
    role.id !== undefined && !heldIds.has(role.id)
  );
  const offered = (options.data?.roles ?? []).some((role) =>
    role.id !== undefined
  );
  const selected = grantable.find((role) => role.id === chosen) ??
    grantable[0];
  const ready = !loading && !notFound && loadError === null &&
    held.data !== null && options.data !== null;
  const settled = canManage
    ? ready || notFound || loadError !== null
    : !organizations.loading;
  useEffect(() => {
    if (!settled || pageHeadingFocused.current) return;
    pageHeadingFocused.current = true;
    focusPageHeading();
  }, [settled]);
  const regrantable = (role: HeldRole): boolean =>
    role.id !== null &&
    (options.data?.roles ?? []).some((option) => option.id === role.id);

  function show(message: string, refused: boolean): void {
    setNotice({ message, refused });
    announce(message);
  }
  function grantOutcome(role: string, status: number): string {
    switch (status) {
      case 201:
        return `Granted ${role} to ${name}.`;
      case 403:
        return `You cannot grant ${role}. Ask an owner.`;
      case 404:
        return `${name} is no longer a member here, or ${role} is no longer available.`;
      case 401:
        return SESSION_ENDED;
      default:
        return `Could not grant ${role}. Please try again.`;
    }
  }
  function revokeOutcome(role: string, status: number): string {
    switch (status) {
      case 204:
        return `Revoked ${role} from ${name}.`;
      case 403:
        return `You cannot revoke ${role}. Ask an owner.`;
      case 404:
        return `${name} no longer holds ${role}, or you can no longer manage members here.`;
      case 401:
        return SESSION_ENDED;
      default:
        return `Could not revoke ${role}. Please try again.`;
    }
  }
  async function settle(status: number): Promise<void> {
    if (status === 401) return;
    setFocusHeading(true);
    await held.reload();
  }
  async function grant(): Promise<void> {
    if (busy.current || !memberPath || !selected) return;
    const role = selected;
    busy.current = true;
    setPending(true);
    setNotice(null);
    try {
      const result = await send(`${memberPath}/roles`, { roleId: role.id });
      show(grantOutcome(role.name, result.status), result.status !== 201);
      await Promise.all([
        settle(result.status),
        result.status === 404 ? options.reload() : undefined,
      ]);
    } catch {
      show(grantOutcome(role.name, 0), true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function revoke(): Promise<void> {
    if (busy.current || !memberPath || !revoking) return;
    const role = revoking;
    busy.current = true;
    setPending(true);
    try {
      const result = await callApi(
        `${memberPath}/roles/${encodeURIComponent(revokeKey(role))}`,
        { method: "DELETE" },
      );
      setRevoking(null);
      show(revokeOutcome(role.name, result.status), result.status !== 204);
      await settle(result.status);
    } catch {
      setRevoking(null);
      show(revokeOutcome(role.name, 0), true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const title = member ? `App access for ${member.name}` : "App access";
  return (
    <>
      <title>{pageTitle(title)}</title>
      <Breadcrumb
        items={[{ label: "Members", href: MEMBERS_PATH }, {
          label: member?.name ?? "App access",
        }]}
      />
      <div ref={pageHeading}>
        <PageHeader
          title={title}
          description={active && member
            ? `The roles ${member.name} holds in ${active.name}.`
            : undefined}
        />
      </div>
      {!active ? <OrganizationPicker /> : !canManage
        ? (
          <EmptyState
            title={`You cannot manage app access in ${active.name}`}
            description="Ask an owner or admin to change what a teammate can do."
            action={<Link href={MEMBERS_PATH}>Back to members</Link>}
          />
        )
        : notFound
        ? (
          <div className="space-y-4">
            {notice
              ? (
                <Alert variant={notice.refused ? "danger" : "default"}>
                  {notice.message}
                </Alert>
              )
              : null}
            <EmptyState
              title="Member not found"
              description="This person is no longer a member, or you can no longer manage members here."
              action={<Link href={MEMBERS_PATH}>Back to members</Link>}
            />
          </div>
        )
        : (
          <section
            aria-busy={loading}
            aria-labelledby={headingId}
            className="space-y-4"
          >
            <h2
              id={headingId}
              ref={rolesHeading}
              tabIndex={-1}
              className="text-lg font-semibold"
            >
              Roles
            </h2>
            {notice && !revoking
              ? (
                <Alert variant={notice.refused ? "danger" : "default"}>
                  {notice.message}
                </Alert>
              )
              : null}
            {loading ? <Skeleton className="h-32 w-full" /> : null}
            {loadError
              ? (
                <LoadError
                  message={loadError.error!}
                  status={loadError.status}
                  onRetry={() => {
                    setFocusHeading(true);
                    void loadError.reload();
                  }}
                />
              )
              : null}
            {ready && roles.length === 0
              ? (
                <EmptyState
                  title="No roles yet"
                  headingLevel={3}
                  description={`${name} has no roles in ${active.name} beyond their membership.`}
                />
              )
              : null}
            {ready && roles.length > 0
              ? (
                <Table label={`Roles ${name} holds`}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Role</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {roles.map((role) => (
                      <TableRow key={revokeKey(role)}>
                        <TableCell>{role.name}</TableCell>
                        <TableCell>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            aria-label={`Revoke ${role.name} from ${name}`}
                            onClick={() => {
                              setNotice(null);
                              setRevoking(role);
                            }}
                          >
                            Revoke
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )
              : null}
            {ready
              ? (
                <form
                  aria-labelledby={grantHeadingId}
                  noValidate
                  className="space-y-4 border-t border-border pt-6"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void grant();
                  }}
                >
                  <h2 id={grantHeadingId} className="text-lg font-semibold">
                    Grant a role
                  </h2>
                  {selected
                    ? (
                      <div className="flex flex-wrap items-end gap-3">
                        <Field label="Role" className="min-w-48">
                          {(control) => (
                            <Select
                              {...control}
                              name="roleId"
                              value={selected.id}
                              onChange={(event) =>
                                setChosen(event.target.value)}
                              className="text-base sm:text-sm"
                            >
                              {grantable.map((role) => (
                                <option key={role.id} value={role.id}>
                                  {role.name}
                                </option>
                              ))}
                            </Select>
                          )}
                        </Field>
                        <Button type="submit" pending={pending}>
                          {pending ? "Granting…" : "Grant role"}
                        </Button>
                      </div>
                    )
                    : (
                      <p className="text-base text-ink-muted sm:text-sm">
                        {offered
                          ? `${name} already holds every role you can grant.`
                          : "No roles are available to grant yet."}
                      </p>
                    )}
                </form>
              )
              : null}
          </section>
        )}
      <Dialog
        open={revoking !== null}
        onClose={() => {
          if (!busy.current) setRevoking(null);
        }}
        title={revoking ? `Revoke ${revoking.name} from ${name}?` : ""}
        description={active && revoking
          ? `${name} loses what ${revoking.name} allows in ${active.name} right away.${
            regrantable(revoking) ? " You can grant it again later." : ""
          }`
          : undefined}
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={() => void revoke()}
          >
            {pending ? "Revoking…" : "Revoke role"}
          </Button>
        }
      />
    </>
  );
}
