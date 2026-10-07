import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { problemFor } from "@/api-client.ts";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import { LoadError } from "@/components/load-error.tsx";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import {
  Alert,
  Breadcrumb,
  Button,
  EmptyState,
  Field,
  Input,
  Link,
  PageHeader,
  Skeleton,
  useAnnounce,
} from "@/components/ui.tsx";
import { useResource } from "@/components/use-resource.ts";
import { useWorkspace } from "@/components/workspace-context.tsx";
import {
  NAME_LIMIT,
  nameProblem,
  nameProblemCopy,
  refusedNameProblem,
} from "@/names.ts";
import type { Project } from "./index.tsx";

export default function NewProject() {
  const { active } = useWorkspace();
  const access = useResource<{ canCreate?: boolean }>(
    active ? "/api/projects" : null,
    "Could not check whether you can create projects here.",
  );
  return (
    <>
      <title>{pageTitle("New project")}</title>
      <Breadcrumb
        items={[{ label: "Projects", href: "/app/projects" }, {
          label: "New project",
        }]}
      />
      <PageHeader
        title="New project"
        description={active
          ? `Start a project for ${active.name}.`
          : "Choose an organization first."}
      />
      {!active
        ? <OrganizationPicker />
        : (
          <section aria-busy={access.loading} className="space-y-4">
            {access.loading
              ? <Skeleton className="h-24 w-full max-w-md" />
              : null}
            {access.error
              ? (
                <LoadError
                  message={access.error}
                  status={access.status}
                  onRetry={access.reload}
                />
              )
              : null}
            {access.data
              ? access.data.canCreate === true
                ? <NewProjectForm />
                : (
                  <EmptyState
                    title="You can't create projects here"
                    description={`Ask an owner or administrator of ${active.name} if you need to start a project.`}
                    action={<Link href="/app/projects">Back to projects</Link>}
                  />
                )
              : null}
          </section>
        )}
    </>
  );
}

function NewProjectForm() {
  const { send } = useApiClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const announce = useAnnounce();
  function show(message: string): void {
    setNotice(message);
    announce(message);
  }
  function refuseName(message: string): void {
    setError(message);
    nameRef.current?.focus();
  }
  async function create(): Promise<void> {
    if (busy.current) return;
    const problem = nameProblem(name.trim());
    if (problem) {
      refuseName(nameProblemCopy(problem, "project"));
      return;
    }
    setError(null);
    busy.current = true;
    setPending(true);
    setNotice(null);
    try {
      const result = await send("/api/projects", { name: name.trim() });
      const project = (result.body as { project?: Project } | null)?.project;
      if (result.status === 201 && project) {
        navigate(`/app/projects/${encodeURIComponent(project.id)}`);
        return;
      }
      const refused = refusedNameProblem(result.body);
      if (result.status === 400 && refused) {
        refuseName(nameProblemCopy(refused, "project"));
        return;
      }
      show(
        result.status === 401
          ? "Your session ended. Sign in again to continue."
          : result.status === 403 || result.status === 400
          ? problemFor(
            result.body,
            "Could not create the project. Check the name and try again.",
          )
          : "Could not create the project. Please try again.",
      );
    } catch {
      show("Could not create the project. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <form
      noValidate
      className="flex max-w-md flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <Field label="Name" error={error}>
        {(control) => (
          <Input
            {...control}
            ref={nameRef}
            name="name"
            autoComplete="off"
            maxLength={NAME_LIMIT}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="text-base sm:text-sm"
          />
        )}
      </Field>
      {notice ? <Alert variant="danger">{notice}</Alert> : null}
      <div>
        <Button type="submit" pending={pending}>
          {pending ? "Creating…" : "Create project"}
        </Button>
      </div>
    </form>
  );
}
