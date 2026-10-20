import type { ReactNode } from "react";
import { Form, redirectDocument } from "react-router";

import { pageTitle } from "../brand.ts";
import {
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
import type { Route } from "./+types/organization-new";
import { actInHref } from "./workspace.tsx";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface OrganizationFormResult {
  nameError?: string;
  slugError?: string;
  error?: string;
}

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("New organization") }];
}

export async function action({
  context,
  request,
}: Route.ActionArgs): Promise<OrganizationFormResult | Response> {
  const form = await request.formData();
  const name = formText(form, "name");
  const slug = formText(form, "slug");
  const problem = nameProblem(name);
  if (problem) return { nameError: nameProblemCopy(problem, "organization") };
  if (!SLUG.test(slug)) {
    return { slugError: "Use lowercase letters, numbers and single hyphens." };
  }
  const answer = await callApi<{ organization: { id: string } }>(
    request,
    context,
    "/api/organizations",
    { method: "POST", body: { name, slug } },
  );
  if (answer.status === 409) return { slugError: "That handle is taken. Choose another." };
  if (answer.status === 400) {
    const refused = refusedNameProblem(answer.body);
    return refused
      ? { nameError: nameProblemCopy(refused, "organization") }
      : { slugError: "Use lowercase letters, numbers and single hyphens." };
  }
  if (answer.status === 403 || answer.status === 429) {
    return { error: "Your account can't create an organization right now." };
  }
  const { organization } = expectOk(request, answer);
  return redirectDocument(actInHref(organization.id, "/app/settings"));
}

export default function OrganizationNew({ actionData }: Route.ComponentProps): ReactNode {
  const result: OrganizationFormResult | undefined = actionData;
  const form = useFocusFirstInvalid(result);
  return (
    <>
      <PageHeader
        title="New organization"
        description="You will own it, and can invite your team next."
      />
      {result?.error ? <Notice tone="danger">{result.error}</Notice> : null}
      <Panel label="Organization details">
        <Form method="post" ref={form} className="space-y-4">
          <TextField
            label="Name"
            name="name"
            required
            maxLength={NAME_LIMIT}
            autoComplete="organization"
            error={result?.nameError}
          />
          <TextField
            label="Handle"
            name="slug"
            required
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            autoComplete="off"
            hint="Lowercase letters, numbers and single hyphens, such as acme-inc."
            error={result?.slugError}
          />
          <SubmitButton>Create organization</SubmitButton>
        </Form>
      </Panel>
    </>
  );
}
