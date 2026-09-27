import { useRef, useState } from "react";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import { LoadError } from "@/components/load-error.tsx";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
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

export default function Members() {
  const { send } = useApiClient();
  const { active } = useWorkspace();
  const roster = useResource<{ members: Member[] }>(
    active
      ? `/api/organizations/${encodeURIComponent(active.id)}/members`
      : null,
    "Could not load team members.",
  );
  const canInvite =
    active?.roles.some((role) => role === "owner" || role === "admin") ?? false;
  const isOwner = active?.roles.includes("owner") ?? false;
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const announce = useAnnounce();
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
        : result.status === 401
        ? "Your session ended. Sign in again to continue."
        : "Could not send the invitation. Please try again.";
      setNotice(message);
      announce(message);
      if (result.status === 201) {
        setEmail("");
        setRole("member");
        setOpen(false);
        await roster.reload();
      }
    } catch {
      const message = "Could not send the invitation. Please try again.";
      setNotice(message);
      announce(message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <>
      <title>{pageTitle("Members")}</title>
      <PageHeader
        title="Members"
        description={active
          ? `People working in ${active.name}.`
          : "Your teammates and invitations."}
        actions={canInvite
          ? <Button type="button" onClick={openInvite}>Invite teammate</Button>
          : undefined}
      />
      {!active ? <OrganizationPicker /> : (
        <section
          aria-busy={roster.loading}
          aria-label="Team members"
          className="space-y-4"
        >
          {notice && !open ? <Alert>{notice}</Alert> : null}
          {roster.loading ? <Skeleton className="h-32 w-full" /> : null}
          {roster.error
            ? (
              <LoadError
                message={roster.error}
                status={roster.status}
                onRetry={roster.reload}
              />
            )
            : null}
          {roster.data?.members.length === 0
            ? (
              <EmptyState
                title="No members to show"
                description="Your team will appear here when people join."
                action={canInvite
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
          {roster.data?.members.length
            ? (
              <Table label="Team members">
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {roster.data.members.map((member) => (
                    <TableRow key={member.id}>
                      <TableCell>{member.name}</TableCell>
                      <TableCell>{member.email ?? "Not shared"}</TableCell>
                      <TableCell>
                        {member.role[0]?.toUpperCase() + member.role.slice(1)}
                      </TableCell>
                      <TableCell>
                        {member.acceptedAt ? "Active" : "Invited"}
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
    </>
  );
}
