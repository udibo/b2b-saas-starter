import type { ReactNode } from "react";
import { Link } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import { ButtonLink, EmptyState, Notice, PageHeader } from "../components/ui.tsx";
import { callApi, expectOk } from "../lib/api.server.ts";
import type { Route } from "./+types/projects";
import { useWorkspace } from "./workspace.tsx";

/** A project as the list shows it. */
export interface ListedProject {
  id: string;
  name: string;
  organizationId: string;
  archived: boolean;
}

type ProjectsData =
  | { allowed: true; projects: ListedProject[]; canCreate: boolean }
  | { allowed: false };

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Projects") }];
}

export async function loader({ context, request }: Route.LoaderArgs): Promise<ProjectsData> {
  const answer = await callApi<{ projects: ListedProject[]; canCreate: boolean }>(
    request,
    context,
    "/api/projects",
  );
  if (answer.status === 403) return { allowed: false };
  const { projects, canCreate } = expectOk(request, answer);
  return { allowed: true, projects, canCreate };
}

export default function Projects({ loaderData }: Route.ComponentProps): ReactNode {
  const workspace = useWorkspace();
  const organizationName = new Map(
    workspace.organizations.map((organization) => [organization.id, organization.name]),
  );
  const newProject =
    loaderData.allowed && loaderData.canCreate ? (
      <ButtonLink to="/app/projects/new">New project</ButtonLink>
    ) : undefined;
  return (
    <>
      <PageHeader
        title="Projects"
        description={workspace.activeOrganization?.name ?? "Every organization you belong to"}
        action={loaderData.allowed && loaderData.projects.length > 0 ? newProject : undefined}
      />
      {!loaderData.allowed ? (
        <Notice>
          Your account can't see projects yet. Ask an administrator of your team for access.
        </Notice>
      ) : loaderData.projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          description={
            loaderData.canCreate
              ? "Create the first project for your team."
              : "Projects your team creates will appear here."
          }
          action={newProject}
        />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface shadow-xs">
          {loaderData.projects.map((project) => (
            <li key={project.id} className="flex items-center justify-between gap-4 p-4">
              <Link to={`/app/projects/${project.id}`} className="font-medium hover:underline">
                {project.name}
              </Link>
              <span className="text-right text-sm text-ink-muted">
                {project.archived ? "Archived · " : ""}
                {organizationName.get(project.organizationId) ?? ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
