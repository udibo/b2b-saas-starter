import type { ReactNode } from "react";
import { Form, redirect } from "react-router";

import { pageTitle } from "../brand.ts";
import {
  ButtonLink,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SubmitButton,
  TextField,
  useFocusFirstInvalid,
} from "../components/ui.tsx";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import { NAME_LIMIT, nameProblem, nameProblemCopy, refusedNameProblem } from "../names.ts";
import type { Route } from "./+types/project-new";
import { useWorkspace } from "./workspace.tsx";

/** What the form shows after a refused submit. */
export interface ProjectFormResult {
  fieldError?: string;
  error?: string;
}

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("New project") }];
}

/** Whether the account may create a project in the organization it acts in; the API decides again on submit. */
export async function loader({
  context,
  request,
}: Route.LoaderArgs): Promise<{ canCreate: boolean }> {
  const answer = await callApi<{ canCreate: boolean }>(request, context, "/api/projects");
  if (answer.status === 403) return { canCreate: false };
  return { canCreate: expectOk(request, answer).canCreate };
}

export async function action({
  context,
  request,
}: Route.ActionArgs): Promise<ProjectFormResult | Response> {
  const name = formText(await request.formData(), "name");
  const problem = nameProblem(name);
  if (problem) return { fieldError: nameProblemCopy(problem, "project") };
  const answer = await callApi<{ project: { id: string } }>(request, context, "/api/projects", {
    method: "POST",
    body: { name },
  });
  if (answer.status === 400) {
    const refused = refusedNameProblem(answer.body);
    return refused
      ? { fieldError: nameProblemCopy(refused, "project") }
      : { error: "Choose an organization to work in before creating a project." };
  }
  if (answer.status === 403) {
    return { error: "Your account can't create projects in this organization." };
  }
  const { project } = expectOk(request, answer);
  return redirect(`/app/projects/${project.id}`);
}

export default function ProjectNew({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const workspace = useWorkspace();
  const result: ProjectFormResult | undefined = actionData;
  const form = useFocusFirstInvalid(result);
  const organization = workspace.activeOrganization;
  return (
    <>
      <PageHeader
        title="New project"
        description={
          workspace.activeOrganization
            ? `In ${workspace.activeOrganization.name}`
            : "Choose an organization first"
        }
      />
      {result?.error ? <Notice tone="danger">{result.error}</Notice> : null}
      {!loaderData.canCreate ? (
        <EmptyState
          title="You can't create projects here"
          description={
            organization
              ? `Ask an owner or administrator of ${organization.name} if you need to start a project.`
              : "Choose an organization to work in first."
          }
          action={
            <ButtonLink to="/app/projects" variant="outline">
              Back to projects
            </ButtonLink>
          }
        />
      ) : (
        <Panel label="Project details">
          <Form method="post" ref={form} className="space-y-4">
            <TextField
              label="Project name"
              name="name"
              required
              maxLength={NAME_LIMIT}
              autoComplete="off"
              error={result?.fieldError}
            />
            <SubmitButton>Create project</SubmitButton>
          </Form>
        </Panel>
      )}
    </>
  );
}
