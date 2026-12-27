import type { ReactNode } from "react";
import { Form, Link, data } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import {
  ConfirmAction,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SubmitButton,
} from "../components/ui.tsx";
import { activeOrganizationBase } from "../lib/active-organization.server.ts";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import type { Route } from "./+types/member-access";
import type { WorkspaceOrganization } from "./workspace.tsx";

interface HeldRole {
  id: string | null;
  builtInRole?: string | null;
  slug: string;
  name: string;
}

/** What revokes a held role: its id, or the slug of a built-in role another surface placed there. */
export function revokeKey(role: HeldRole): string {
  return role.id ?? role.builtInRole ?? "";
}

interface RoleOption {
  id?: string;
  slug: string;
  name: string;
}

type MemberAccessData =
  | { canManage: false; organizationName: string }
  | { canManage: true; memberName: string; held: HeldRole[]; grantable: RoleOption[] };

const MANAGERS = new Set(["owner", "admin"]);

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("App access") }];
}

export async function loader({
  context,
  params,
  request,
}: Route.LoaderArgs): Promise<MemberAccessData> {
  const { organizations, activeOrganizationId } = expectOk(
    request,
    await callApi<{ organizations: WorkspaceOrganization[]; activeOrganizationId: string | null }>(
      request,
      context,
      "/api/organizations",
    ),
  );
  const active = organizations.find((organization) => organization.id === activeOrganizationId);
  if (!active) throw data(null, { status: 404 });
  if (!active.roles.some((role) => MANAGERS.has(role))) {
    return { canManage: false, organizationName: active.name };
  }
  const base = `/api/organizations/${encodeURIComponent(active.id)}`;
  const member = encodeURIComponent(params.userId);
  const [members, held, options] = await Promise.all([
    callApi<{ members: { userId: string; name: string }[] }>(request, context, `${base}/members`),
    callApi<{ roles: HeldRole[] }>(request, context, `${base}/members/${member}/roles`),
    callApi<{ roles: RoleOption[] }>(request, context, `${base}/member-roles?scope=app`),
  ]);
  const roster = expectOk(request, members).members;
  const heldRoles = expectOk(request, held).roles;
  const heldIds = new Set(heldRoles.map((role) => role.id));
  return {
    canManage: true,
    memberName: roster.find((entry) => entry.userId === params.userId)?.name ?? "This member",
    held: heldRoles,
    grantable: expectOk(request, options).roles.filter(
      (option) => option.id !== undefined && !heldIds.has(option.id),
    ),
  };
}

/** What the page says once a grant or a revoke of `role` for `member` answered `status`. */
export function accessOutcome(
  granting: boolean,
  status: number,
  role: string,
  member: string,
): { ok: string } | { error: string } {
  const verb = granting ? "grant" : "revoke";
  if (status === 201 || status === 204) {
    return { ok: granting ? `Granted ${role} to ${member}.` : `Revoked ${role} from ${member}.` };
  }
  if (status === 403) return { error: `You cannot ${verb} ${role}. Ask an owner.` };
  if (status === 404) {
    return {
      error: granting
        ? `${member} is no longer a member here, or ${role} is no longer available.`
        : `${member} no longer holds ${role}, or you can no longer manage members here.`,
    };
  }
  return { error: `Could not ${verb} ${role}. Please try again.` };
}

export async function action({
  context,
  params,
  request,
}: Route.ActionArgs): Promise<{ error: string } | { ok: string }> {
  const form = await request.formData();
  const roleId = formText(form, "roleId");
  const base = `${await activeOrganizationBase(request, context)}/members/${encodeURIComponent(params.userId)}/roles`;
  const granting = formText(form, "intent") === "grant";
  const answer = granting
    ? await callApi(request, context, base, { method: "POST", body: { roleId } })
    : await callApi(request, context, `${base}/${encodeURIComponent(roleId)}`, {
        method: "DELETE",
      });
  if (answer.status === 401) expectOk(request, answer);
  return accessOutcome(
    granting,
    answer.status,
    formText(form, "roleName") || "that role",
    formText(form, "memberName") || "This member",
  );
}

function ManagedAccess({
  memberName,
  held,
  grantable,
}: {
  memberName: string;
  held: HeldRole[];
  grantable: RoleOption[];
}): ReactNode {
  return (
    <>
      <Panel label="Roles held">
        <h2 className="text-lg font-semibold">Roles in this organization</h2>
        {held.length === 0 ? (
          <p className="text-ink-muted">No roles yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {held.map((role) => (
              <li
                key={role.id ?? role.slug}
                className="flex items-center justify-between gap-3 py-3"
              >
                <span>{role.name}</span>
                {revokeKey(role) ? (
                  <ConfirmAction
                    id={`revoke-${revokeKey(role)}`}
                    label={`Revoke ${role.name} from ${memberName}`}
                    title={`Revoke ${role.name} from ${memberName}?`}
                    description={`${memberName} loses what ${role.name} allows here right away.`}
                    confirmLabel="Revoke role"
                    fields={{
                      roleId: revokeKey(role),
                      intent: "revoke",
                      roleName: role.name,
                      memberName,
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel label="Grant a role">
        <h2 className="text-lg font-semibold">Grant a role</h2>
        {grantable.length === 0 ? (
          <p className="text-ink-muted">There are no more roles to grant.</p>
        ) : (
          <ul className="divide-y divide-border">
            {grantable.map((role) => (
              <li key={role.slug} className="flex items-center justify-between gap-3 py-3">
                <span>{role.name}</span>
                <Form method="post">
                  <input type="hidden" name="intent" value="grant" />
                  <input type="hidden" name="roleName" value={role.name} />
                  <input type="hidden" name="memberName" value={memberName} />
                  <SubmitButton name="roleId" value={role.id}>
                    Grant {role.name}
                  </SubmitButton>
                </Form>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

export default function MemberAccess({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  return (
    <>
      <p>
        <Link to="/app/settings" className="text-sm text-accent underline underline-offset-2">
          Back to settings
        </Link>
      </p>
      <PageHeader
        title="App access"
        description={loaderData.canManage ? loaderData.memberName : undefined}
      />
      {actionData && "error" in actionData ? (
        <Notice tone="danger">{actionData.error}</Notice>
      ) : null}
      {actionData && "ok" in actionData ? <Notice tone="ok">{actionData.ok}</Notice> : null}
      {loaderData.canManage ? (
        <ManagedAccess
          memberName={loaderData.memberName}
          held={loaderData.held}
          grantable={loaderData.grantable}
        />
      ) : (
        <EmptyState
          title={`You cannot manage app access in ${loaderData.organizationName}`}
          description="Ask an owner or admin to change what a teammate can do."
        />
      )}
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
