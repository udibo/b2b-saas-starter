import { useRef, useState } from "react";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Dialog,
  Field,
  Input,
  Link,
  PageHeader,
  useAnnounce,
} from "@/components/ui.tsx";
import {
  type Organization,
  useWorkspace,
} from "@/components/workspace-context.tsx";
import {
  NAME_LIMIT,
  nameProblem,
  nameProblemCopy,
  refusedNameProblem,
} from "@/names.ts";

const SESSION_ENDED = "Your session ended. Sign in again to continue.";
const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function OrganizationDetails({ organization }: { organization: Organization }) {
  return (
    <dl className="grid gap-5 sm:grid-cols-2">
      <div className="space-y-1">
        <dt className="font-medium">Name</dt>
        <dd className="break-words text-ink-muted">{organization.name}</dd>
      </div>
      <div className="space-y-1">
        <dt className="font-medium">Handle</dt>
        <dd className="break-words text-ink-muted">{organization.slug}</dd>
      </div>
    </dl>
  );
}

function RenameForm({ organization }: { organization: Organization }) {
  const { callApi } = useApiClient();
  const { organizations } = useWorkspace();
  const [name, setName] = useState(organization.name);
  const [slug, setSlug] = useState(organization.slug);
  const [errors, setErrors] = useState<{ name?: string; slug?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const announce = useAnnounce();
  function show(message: string): void {
    setNotice(message);
    announce(message);
  }
  async function save(): Promise<void> {
    if (busy.current) return;
    const problem = nameProblem(name.trim());
    const invalid = {
      name: problem ? nameProblemCopy(problem, "organization") : undefined,
      slug: HANDLE.test(slug.trim())
        ? undefined
        : "Use lowercase letters, numbers, and single hyphens.",
    };
    setErrors(invalid);
    if (invalid.name || invalid.slug) {
      (invalid.name ? nameRef : slugRef).current?.focus();
      return;
    }
    const changes = {
      ...(name.trim() !== organization.name ? { name: name.trim() } : {}),
      ...(slug.trim() !== organization.slug ? { slug: slug.trim() } : {}),
    };
    if (!changes.name && !changes.slug) {
      show("Nothing to save yet.");
      return;
    }
    busy.current = true;
    setPending(true);
    setNotice(null);
    try {
      const result = await callApi(
        `/api/organizations/${encodeURIComponent(organization.id)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(changes),
        },
      );
      if (result.status === 200) {
        show("Saved.");
        await organizations.reload();
        return;
      }
      const refusedName = refusedNameProblem(result.body);
      if (result.status === 400 && refusedName) {
        setErrors({ name: nameProblemCopy(refusedName, "organization") });
        nameRef.current?.focus();
        return;
      }
      if (result.status === 409) {
        setErrors({ slug: "This handle is already in use. Choose another." });
        slugRef.current?.focus();
      }
      show(
        result.status === 401
          ? SESSION_ENDED
          : result.status === 404
          ? "You can no longer change this organization."
          : result.status === 409
          ? "That handle is taken. Choose another."
          : "Could not save the changes. Please try again.",
      );
    } catch {
      show("Could not save the changes. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <form
      noValidate
      className="flex max-w-lg flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field label="Name" error={errors.name}>
        {(control) => (
          <Input
            {...control}
            ref={nameRef}
            name="name"
            autoComplete="organization"
            maxLength={NAME_LIMIT}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="text-base sm:text-sm"
          />
        )}
      </Field>
      <Field
        label="Handle"
        hint="The stable name in links that switch to this organization."
        error={errors.slug}
      >
        {(control) => (
          <Input
            {...control}
            ref={slugRef}
            name="slug"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={63}
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            className="text-base sm:text-sm"
          />
        )}
      </Field>
      {notice ? <Alert>{notice}</Alert> : null}
      <div>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

function DangerZone({ organization }: { organization: Organization }) {
  const { callApi } = useApiClient();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);
  const announce = useAnnounce();
  async function remove(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setNotice(null);
    try {
      const result = await callApi(
        `/api/organizations/${encodeURIComponent(organization.id)}`,
        { method: "DELETE" },
      );
      if (result.status === 204) {
        globalThis.location.assign(
          `/auth/login?return_to=${encodeURIComponent("/app/projects")}`,
        );
        return;
      }
      setConfirming(false);
      const message = result.status === 401
        ? SESSION_ENDED
        : result.status === 403
        ? "Only an owner can delete the organization."
        : result.status === 409
        ? "This organization still holds access elsewhere, so it cannot be deleted yet. Remove that access first."
        : result.status === 404
        ? "You can no longer manage this organization."
        : "Could not delete the organization. Please try again.";
      setNotice(message);
      announce(message);
    } catch {
      setConfirming(false);
      const message = "Could not delete the organization. Please try again.";
      setNotice(message);
      announce(message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <Card>
      <CardHeader
        title="Danger zone"
        description="Deleting the organization removes every member from it."
      />
      <div className="flex flex-col gap-3 px-4 py-3">
        {notice ? <Alert variant="danger">{notice}</Alert> : null}
        <div>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              setNotice(null);
              setConfirming(true);
            }}
          >
            Delete organization
          </Button>
        </div>
      </div>
      <Dialog
        open={confirming}
        onClose={() => {
          if (!busy.current) setConfirming(false);
        }}
        title={`Delete ${organization.name}?`}
        description="Its members lose access, its invitations stop working, and this cannot be undone."
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={() => void remove()}
          >
            {pending ? "Deleting…" : "Delete organization"}
          </Button>
        }
      />
    </Card>
  );
}

export default function OrganizationSettings() {
  const { active } = useWorkspace();
  const canManage =
    active?.roles.some((role) => role === "owner" || role === "admin") ?? false;
  const isOwner = active?.roles.includes("owner") ?? false;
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
            {canManage
              ? <RenameForm key={active.id} organization={active} />
              : <OrganizationDetails organization={active} />}
            <p>
              <Link href="/app/settings/members">Manage members</Link>
            </p>
            {isOwner
              ? <DangerZone key={active.id} organization={active} />
              : null}
          </>
        )
        : <OrganizationPicker />}
    </>
  );
}
