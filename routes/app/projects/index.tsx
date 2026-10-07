import { pageTitle } from "@/brand.ts";
import { LoadError } from "@/components/load-error.tsx";
import { OrganizationPicker } from "@/components/organization-picker.tsx";
import {
  Badge,
  EmptyState,
  Link,
  PageHeader,
  Skeleton,
} from "@/components/ui.tsx";
import { useResource } from "@/components/use-resource.ts";
import { useWorkspace } from "@/components/workspace-context.tsx";

export interface Project {
  id: string;
  name: string;
  organizationId: string;
  archived: boolean;
}
interface ProjectsBody {
  projects: Project[];
  canCreate?: boolean;
}

export default function Projects() {
  const { active } = useWorkspace();
  const projects = useResource<ProjectsBody>(
    active ? "/api/projects" : null,
    "Could not load your projects. Ask an administrator if you need access.",
  );
  const canCreate = projects.data?.canCreate === true;
  return (
    <>
      <title>{pageTitle("Projects")}</title>
      <PageHeader
        title="Projects"
        description={active
          ? `Work shared with ${active.name}.`
          : "Your team's work, together."}
        actions={canCreate && projects.data?.projects.length
          ? <Link href="/app/projects/new">New project</Link>
          : undefined}
      />
      {!active ? <OrganizationPicker /> : (
        <section
          aria-busy={projects.loading}
          aria-label="Project list"
          className="space-y-4"
        >
          {projects.loading
            ? (
              <>
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </>
            )
            : null}
          {projects.error
            ? (
              <LoadError
                message={projects.error}
                status={projects.status}
                onRetry={projects.reload}
              />
            )
            : null}
          {projects.data?.projects.length === 0
            ? (
              canCreate
                ? (
                  <EmptyState
                    title="No projects yet"
                    description={`Create the first project for ${active.name}.`}
                    action={<Link href="/app/projects/new">New project</Link>}
                  />
                )
                : (
                  <EmptyState
                    title="No projects yet"
                    description="Projects your team creates will appear here. Ask an owner or administrator if you need to start one."
                    action={
                      <Link href="/app/settings/members">View your team</Link>
                    }
                  />
                )
            )
            : null}
          {projects.data?.projects.length
            ? (
              <ul role="list" className="divide-y divide-border">
                {projects.data.projects.map((project) => (
                  <li
                    key={project.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-5"
                  >
                    <Link
                      href={`/app/projects/${encodeURIComponent(project.id)}`}
                    >
                      {project.name}
                    </Link>
                    <Badge variant={project.archived ? "outline" : "ok"}>
                      {project.archived ? "Archived" : "Active"}
                    </Badge>
                  </li>
                ))}
              </ul>
            )
            : null}
        </section>
      )}
    </>
  );
}
