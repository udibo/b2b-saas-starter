import { useEffect, useRef, useState } from "react";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import { LoadError } from "@/components/load-error.tsx";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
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

interface Member {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string | null;
  acceptedAt: string | null;
}

interface Person {
  userId: string;
  name: string;
  email: string | null;
  roles: string[];
}

interface Invitation {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
}

const SESSION_ENDED = "Your session ended. Sign in again to continue.";
const TIER_ORDER = ["owner", "admin", "member"];

function roleLabel(role: string): string {
  return role[0]?.toUpperCase() + role.slice(1);
}

function tierRank(role: string): number {
  const index = TIER_ORDER.indexOf(role);
  return index === -1 ? TIER_ORDER.length : index;
}

function peopleOf(members: Member[]): Person[] {
  const people = new Map<string, Person>();
  for (const member of members) {
    const person = people.get(member.userId) ?? {
      userId: member.userId,
      name: member.name,
      email: member.email,
      roles: [],
    };
    person.roles.push(member.role);
    people.set(member.userId, person);
  }
  return [...people.values()].map((person) => ({
    ...person,
    roles: [...person.roles].sort((a, b) => tierRank(a) - tierRank(b)),
  }));
}

function isExpired(invitation: Invitation): boolean {
  return new Date(invitation.expiresAt).getTime() < Date.now();
}

export default function Members() {
  const { callApi, send } = useApiClient();
  const { active, organizations, userId } = useWorkspace();
  const canManage =
    active?.roles.some((role) => role === "owner" || role === "admin") ?? false;
  const isOwner = active?.roles.includes("owner") ?? false;
  const organizationPath = active
    ? `/api/organizations/${encodeURIComponent(active.id)}`
    : null;
  const roster = useResource<{ members: Member[] }>(
    organizationPath ? `${organizationPath}/members` : null,
    "Could not load team members.",
  );
  const invitations = useResource<{ invitations: Invitation[] }>(
    organizationPath && canManage ? `${organizationPath}/invitations` : null,
    "Could not load open invitations.",
  );
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [withdrawing, setWithdrawing] = useState<Invitation | null>(null);
  const [focusHeading, setFocusHeading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const announce = useAnnounce();
  const loading = roster.loading || invitations.loading;
  useEffect(() => {
    if (!focusHeading || loading) return;
    const title = heading.current?.querySelector("h1");
    if (title) {
      title.tabIndex = -1;
      title.focus();
    }
    setFocusHeading(false);
  }, [focusHeading, loading]);
  function show(message: string): void {
    setNotice(message);
    announce(message);
  }
  function openInvite(): void {
    setNotice(null);
    setError(null);
    setOpen(true);
  }
  async function invite(): Promise<void> {
    if (busy.current || !active) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.");
      input.current?.focus();
      return;
    }
    setError(null);
    setNotice(null);
    busy.current = true;
    setPending(true);
    try {
      const result = await send(
        `/api/organizations/${encodeURIComponent(active.id)}/invitations`,
        { email: email.trim(), role },
      );
      const message = result.status === 201
        ? `Invited ${email.trim()} to ${active.name}.`
        : result.status === 403
        ? "You cannot invite this person with that role. Ask an owner or administrator."
        : result.status === 409
        ? `${email.trim()} already holds that role in ${active.name}, or already has an invitation to it.`
        : result.status === 401
        ? SESSION_ENDED
        : "Could not send the invitation. Please try again.";
      show(message);
      if (result.status === 201) {
        setEmail("");
        setRole("member");
        setOpen(false);
        await Promise.all([roster.reload(), invitations.reload()]);
      }
    } catch {
      show("Could not send the invitation. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function removalOutcome(
    person: Person,
    status: number,
    body: unknown,
  ): string {
    const code = (body as { code?: unknown } | null)?.code;
    switch (status) {
      case 204:
        return `Removed ${person.name} from ${active?.name}.`;
      case 403:
        return `Only an owner can remove ${person.name}, who is an owner here.`;
      case 409:
        return `${person.name} is the only owner of ${active?.name}. Make someone else an owner first.`;
      case 400:
        return code === "self_removal"
          ? "You cannot remove yourself. Ask another owner or administrator."
          : `Could not remove ${person.name}. Please try again.`;
      case 404:
        return `${person.name} is no longer a member, or you can no longer manage members here.`;
      case 401:
        return SESSION_ENDED;
      default:
        return `Could not remove ${person.name}. Please try again.`;
    }
  }
  async function remove(): Promise<void> {
    if (busy.current || !active || !removing) return;
    const person = removing;
    busy.current = true;
    setPending(true);
    try {
      const result = await callApi(
        `/api/organizations/${encodeURIComponent(active.id)}/members/${
          encodeURIComponent(person.userId)
        }`,
        { method: "DELETE" },
      );
      setRemoving(null);
      show(removalOutcome(person, result.status, result.body));
      if (result.status !== 401) {
        setFocusHeading(true);
        await Promise.all([roster.reload(), organizations.reload()]);
      }
    } catch {
      setRemoving(null);
      show(removalOutcome(person, 0, null));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function withdrawalOutcome(invitation: Invitation, status: number): string {
    switch (status) {
      case 204:
        return `Withdrew the invitation to ${invitation.email}.`;
      case 404:
        return `The invitation to ${invitation.email} is no longer open, or you can no longer manage invitations here.`;
      case 401:
        return SESSION_ENDED;
      default:
        return `Could not withdraw the invitation to ${invitation.email}. Please try again.`;
    }
  }
  async function withdraw(): Promise<void> {
    if (busy.current || !active || !withdrawing) return;
    const invitation = withdrawing;
    busy.current = true;
    setPending(true);
    try {
      const result = await callApi(
        `/api/organizations/${encodeURIComponent(active.id)}/invitations/${
          encodeURIComponent(invitation.id)
        }`,
        { method: "DELETE" },
      );
      setWithdrawing(null);
      show(withdrawalOutcome(invitation, result.status));
      if (result.status === 204 || result.status === 404) {
        setFocusHeading(true);
        await invitations.reload();
      }
    } catch {
      setWithdrawing(null);
      show(withdrawalOutcome(invitation, 0));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const people = peopleOf(roster.data?.members ?? []);
  const openInvitations = invitations.data?.invitations ?? [];
  const nobody = roster.data !== null && people.length === 0 &&
    openInvitations.length === 0;
  return (
    <>
      <title>{pageTitle("Members")}</title>
      <div ref={heading}>
        <PageHeader
          title="Members"
          description={active
            ? `People working in ${active.name}.`
            : "Your teammates and invitations."}
          actions={canManage
            ? (
              <Button type="button" onClick={openInvite}>
                Invite teammate
              </Button>
            )
            : undefined}
        />
      </div>
      {!active ? <OrganizationPicker /> : (
        <section
          aria-busy={loading}
          aria-label="Team members"
          className="space-y-4"
        >
          {notice && !open && !removing && !withdrawing
            ? <Alert>{notice}</Alert>
            : null}
          {loading ? <Skeleton className="h-32 w-full" /> : null}
          {roster.error
            ? (
              <LoadError
                message={roster.error}
                status={roster.status}
                onRetry={roster.reload}
              />
            )
            : null}
          {!roster.error && invitations.error
            ? (
              <LoadError
                message={invitations.error}
                status={invitations.status}
                onRetry={invitations.reload}
              />
            )
            : null}
          {nobody
            ? (
              <EmptyState
                title="No members to show"
                description="Your team will appear here when people join."
                action={canManage
                  ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={openInvite}
                    >
                      Invite teammate
                    </Button>
                  )
                  : undefined}
              />
            )
            : null}
          {people.length || openInvitations.length
            ? (
              <Table label="Members and invitations">
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Roles</TableHead>
                    <TableHead>Status</TableHead>
                    {canManage ? <TableHead>Actions</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {people.map((person) => (
                    <TableRow key={person.userId}>
                      <TableCell>{person.name}</TableCell>
                      <TableCell>{person.email ?? "Not shared"}</TableCell>
                      <TableCell>
                        {person.roles.map(roleLabel).join(", ")}
                      </TableCell>
                      <TableCell>
                        <Badge variant="ok">Active</Badge>
                      </TableCell>
                      {canManage
                        ? (
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-3">
                              <Link
                                href={`/app/settings/members/${
                                  encodeURIComponent(person.userId)
                                }`}
                                aria-label={`App access for ${person.name}`}
                                className="whitespace-nowrap"
                              >
                                App access
                              </Link>
                              {person.userId !== userId &&
                                  (!person.roles.includes("owner") || isOwner)
                                ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    aria-label={`Remove ${person.name}`}
                                    onClick={() => {
                                      setNotice(null);
                                      setRemoving(person);
                                    }}
                                  >
                                    Remove
                                  </Button>
                                )
                                : null}
                            </div>
                          </TableCell>
                        )
                        : null}
                    </TableRow>
                  ))}
                  {openInvitations.map((invitation) => (
                    <TableRow key={invitation.id}>
                      <TableCell>
                        <span className="text-ink-muted">Not joined yet</span>
                      </TableCell>
                      <TableCell>{invitation.email}</TableCell>
                      <TableCell>{roleLabel(invitation.role)}</TableCell>
                      <TableCell>
                        <Badge
                          variant={isExpired(invitation) ? "danger" : "outline"}
                        >
                          {isExpired(invitation) ? "Expired" : "Invited"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`Withdraw the invitation to ${invitation.email}`}
                          onClick={() => {
                            setNotice(null);
                            setWithdrawing(invitation);
                          }}
                        >
                          Withdraw
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
            : null}
        </section>
      )}
      <Dialog
        open={open}
        onClose={() => {
          if (!busy.current) setOpen(false);
        }}
        title="Invite a teammate"
        description="They can join your organization after accepting the invitation."
        actions={
          <Button type="submit" form="invite-teammate" pending={pending}>
            {pending ? "Sending…" : "Send invitation"}
          </Button>
        }
      >
        <form
          id="invite-teammate"
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void invite();
          }}
        >
          <Field label="Email" error={error}>
            {(control) => (
              <Input
                {...control}
                ref={input}
                name="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="text-base sm:text-sm"
              />
            )}
          </Field>
          <Field label="Role">
            {(control) => (
              <Select
                {...control}
                name="role"
                value={role}
                onChange={(event) => setRole(event.target.value)}
                className="text-base sm:text-sm"
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
                {isOwner ? <option value="owner">Owner</option> : null}
              </Select>
            )}
          </Field>
          {notice ? <Alert variant="danger">{notice}</Alert> : null}
        </form>
      </Dialog>
      <Dialog
        open={removing !== null}
        onClose={() => {
          if (!busy.current) setRemoving(null);
        }}
        title={removing ? `Remove ${removing.name}?` : ""}
        description={active
          ? `They lose every role they hold in ${active.name} right away. You can invite them again later.`
          : undefined}
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={() => void remove()}
          >
            {pending ? "Removing…" : "Remove member"}
          </Button>
        }
      />
      <Dialog
        open={withdrawing !== null}
        onClose={() => {
          if (!busy.current) setWithdrawing(null);
        }}
        title={withdrawing
          ? `Withdraw the invitation to ${withdrawing.email}?`
          : ""}
        description="The link they were sent stops working. You can invite them again later."
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={() => void withdraw()}
          >
            {pending ? "Withdrawing…" : "Withdraw invitation"}
          </Button>
        }
      />
    </>
  );
}
