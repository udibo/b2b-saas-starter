import { useRef, useState } from "react";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import {
  Alert,
  Breadcrumb,
  Button,
  Field,
  Input,
  PageHeader,
  useAnnounce,
} from "@/components/ui.tsx";
import {
  NAME_LIMIT,
  nameProblem,
  nameProblemCopy,
  refusedNameProblem,
} from "@/names.ts";

export default function NewOrganization() {
  const { send } = useApiClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [errors, setErrors] = useState<{ name?: string; slug?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const announce = useAnnounce();
  async function create(): Promise<void> {
    if (busy.current) return;
    const problem = nameProblem(name.trim());
    const invalid = {
      name: problem ? nameProblemCopy(problem, "organization") : undefined,
      slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())
        ? undefined
        : "Use lowercase letters, numbers, and single hyphens.",
    };
    setErrors(invalid);
    if (invalid.name || invalid.slug) {
      (invalid.name ? nameRef : slugRef).current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setNotice(null);
    try {
      const result = await send("/api/organizations", {
        name: name.trim(),
        slug: slug.trim(),
      });
      const organization =
        (result.body as { organization?: { slug?: string } } | null)
          ?.organization;
      if (result.status === 201 && organization?.slug) {
        globalThis.location.assign(
          `/auth/login?organization=${
            encodeURIComponent(organization.slug)
          }&return_to=${encodeURIComponent("/app/projects")}`,
        );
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
      const message = result.status === 401
        ? "Your session ended. Sign in again to continue."
        : result.status === 403
        ? "You cannot create an organization. Contact an administrator."
        : "Could not create the organization. Check the details and try again.";
      setNotice(message);
      announce(message);
    } catch {
      const message = "Could not create the organization. Please try again.";
      setNotice(message);
      announce(message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <>
      <title>{pageTitle("Create organization")}</title>
      <Breadcrumb
        items={[{ label: "Organizations", href: "/app/organizations" }, {
          label: "Create organization",
        }]}
      />
      <PageHeader
        title="Create organization"
        description="Give your team a place to work together."
      />
      <form
        noValidate
        className="flex max-w-md flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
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
          hint="A short, unique name for your organization."
          error={errors.slug}
        >
          {(control) => (
            <Input
              {...control}
              ref={slugRef}
              name="slug"
              autoComplete="off"
              maxLength={63}
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              className="text-base sm:text-sm"
            />
          )}
        </Field>
        {notice ? <Alert variant="danger">{notice}</Alert> : null}
        <div>
          <Button type="submit" pending={pending}>
            {pending ? "Creating…" : "Create organization"}
          </Button>
        </div>
      </form>
    </>
  );
}
