import type { ReactNode } from "react";
import { Link } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import { ConfirmAction, Notice, PageHeader, Panel } from "../components/ui.tsx";
import { callApi, expectOk } from "../lib/api.server.ts";
import type { Route } from "./+types/project";
import type { ListedProject } from "./projects.tsx";
import { useWorkspace } from "./workspace.tsx";

export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
  return [{ title: pageTitle(loaderData?.project.name ?? "Project") }];
}

export async function loader({
  context,
  params,
  request,
}: Route.LoaderArgs): Promise<{ project: ListedProject; canArchive: boolean }> {
  return expectOk(
    request,
    await callApi<{ project: ListedProject; canArchive: boolean }>(
      request,
      context,
      `/api/projects/${encodeURIComponent(params.projectId)}`,
    ),
  );
}

export async function action({
  context,
  params,
  request,
}: Route.ActionArgs): Promise<{ error: string } | { ok: string }> {
  const answer = await callApi<{ project: ListedProject }>(
    request,
    context,
    `/api/projects/${encodeURIComponent(params.projectId)}/archive`,
    { method: "POST" },
  );
  if (answer.status === 403) {
    return { error: "Your account can't archive projects in this organization." };
  }
  return { ok: `Archived ${expectOk(request, answer).project.name}.` };
}

export default function Project({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const { project, canArchive } = loaderData;
  const workspace = useWorkspace();
  const organization = workspace.organizations.find(({ id }) => id === project.organizationId);
  return (
    <>
      <p>
        <Link to="/app/projects" className="text-sm text-accent underline underline-offset-2">
          All projects
        </Link>
      </p>
      <PageHeader title={project.name} description={organization?.name} />
      {actionData && "error" in actionData ? (
        <Notice tone="danger">{actionData.error}</Notice>
      ) : null}
      {actionData && "ok" in actionData ? (
        <Notice tone="ok">{actionData.ok}</Notice>
      ) : project.archived ? (
        <Notice announce={!actionData}>This project is archived.</Notice>
      ) : canArchive ? (
        <Panel label="Archive">
          <h2 className="font-semibold">Archive this project</h2>
          <p className="text-ink-muted">
            Archived projects stay listed and can no longer be changed.
          </p>
          <ConfirmAction
            id="archive"
            label="Archive project"
            title={`Archive ${project.name}?`}
            description="This marks the project as complete. Your team can still read it."
            confirmLabel="Archive"
            fields={{ intent: "archive" }}
          />
        </Panel>
      ) : null}
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
