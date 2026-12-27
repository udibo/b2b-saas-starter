import type { ReactNode } from "react";
import { Form, Link, redirectDocument } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import {
  ButtonLink,
  ConfirmAction,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SubmitButton,
  TextField,
  useFocusFirstInvalid,
} from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { activeOrganizationId } from "../lib/active-organization.server.ts";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import { NAME_LIMIT, nameProblem, nameProblemCopy, refusedNameProblem } from "../names.ts";
import type { Route } from "./+types/settings";
import { useWorkspace } from "./workspace.tsx";

interface Member {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string | null;
  acceptedAt: string | null;
}

interface Invitation {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  /** Decided when the page loads, so a render never reads the clock. */
  expired?: boolean;
}

interface RoleOption {
  id?: string;
  slug: string;
  name: string;
}

type SettingsData =
  | { organizationId: null }
  | {
      organizationId: string;
      me: string;
      members: Member[];
      invitations: Invitation[] | null;
      /** Offers to people who already have an account; `null` for a plain member. */
      offers: Member[] | null;
      roleOptions: RoleOption[] | null;
    };

const INTENTS = ["invite", "withdraw", "withdraw-offer", "remove", "rename", "delete"] as const;

const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What a settings form answers: a page-level outcome, or errors tied to its fields. */
export interface SettingsResult {
  intent: Intent;
  error?: string;
  ok?: string;
  fieldErrors?: { email?: string; name?: string; slug?: string };
}

type Intent = (typeof INTENTS)[number];

function isIntent(value: string): value is Intent {
  return (INTENTS as readonly string[]).includes(value);
}

/** What the page says when the organization refused a change, by intent and status. */
export function refusalCopy(intent: Intent, answer: { status: number; body: unknown }): string {
  const code: unknown =
    typeof answer.body === "object" && answer.body !== null
      ? Reflect.get(answer.body, "code")
      : undefined;
  if (code === "self_removal") {
    return "You can't remove yourself. Ask another owner or administrator.";
  }
  switch (answer.status) {
    case 403:
      return "Only an owner can do that.";
    case 404:
      return intent === "remove" || intent === "withdraw" || intent === "withdraw-offer"
        ? "That person or invitation is no longer here, or you can't manage this organization."
        : "You can't manage this organization.";
    case 409:
      return {
        invite: "That address already has an open invitation.",
        rename: "This handle is already in use. Choose another.",
        delete: "This organization still has access to something, so it can't be deleted yet.",
        remove: "An organization needs at least one owner.",
        withdraw: "That invitation can't be withdrawn.",
        "withdraw-offer": "They already accepted, so there is no offer to withdraw.",
      }[intent];
    case 429:
      return "Too many changes at once. Try again in a minute.";
    default:
      return "That didn't work. Check the details and try again.";
  }
}

function roleName(slug: string, options: RoleOption[] | null): string {
  return options?.find((option) => option.slug === slug)?.name ?? slug;
}

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Settings") }];
}

export async function loader({ context, request }: Route.LoaderArgs): Promise<SettingsData> {
  const organizationId = await activeOrganizationId(request, context);
  if (!organizationId) return { organizationId: null };
  const base = `/api/organizations/${encodeURIComponent(organizationId)}`;
  const [members, invitations, offers, roleOptions] = await Promise.all([
    callApi<{ members: Member[] }>(request, context, `${base}/members`),
    callApi<{ invitations: Invitation[] }>(request, context, `${base}/invitations`),
    callApi<{ members: Member[] }>(request, context, `${base}/members?status=pending`),
    callApi<{ roles: RoleOption[] }>(request, context, `${base}/member-roles`),
  ]);
  return {
    organizationId,
    me: context.get(requestContext).session.user?.sub ?? "",
    members: expectOk(request, members).members,
    invitations:
      invitations.status === 404
        ? null
        : expectOk(request, invitations).invitations.map((invitation) => ({
            ...invitation,
            expired: Date.parse(invitation.expiresAt) < Date.now(),
          })),
    offers: offers.status === 404 ? null : expectOk(request, offers).members,
    roleOptions: roleOptions.status === 404 ? null : expectOk(request, roleOptions).roles,
  };
}

export async function action({
  context,
  request,
}: Route.ActionArgs): Promise<SettingsResult | Response> {
  const form = await request.formData();
  const named = formText(form, "intent");
  const intent: Intent = isIntent(named) ? named : "invite";
  if (!isIntent(named))
    return { intent, error: "That didn't work. Check the details and try again." };
  const organizationId = await activeOrganizationId(request, context);
  if (!organizationId) return { intent, error: "Choose an organization first." };
  const base = `/api/organizations/${encodeURIComponent(organizationId)}`;
  const field = (name: string): string => formText(form, name);
  let answer: { status: number; body: unknown };
  switch (intent) {
    case "invite": {
      const email = field("email");
      if (!EMAIL.test(email)) {
        return { intent, fieldErrors: { email: "Enter a valid email address." } };
      }
      answer = await callApi(request, context, `${base}/invitations`, {
        method: "POST",
        body: { email, role: field("role") || "member" },
      });
      if (answer.status === 201) return { intent, ok: `Invitation sent to ${email}.` };
      break;
    }
    case "withdraw":
      answer = await callApi(
        request,
        context,
        `${base}/invitations/${encodeURIComponent(field("invitationId"))}`,
        { method: "DELETE" },
      );
      if (answer.status === 204) return { intent, ok: "Invitation withdrawn." };
      break;
    case "withdraw-offer":
      answer = await callApi(
        request,
        context,
        `${base}/offers/${encodeURIComponent(field("userId"))}/${encodeURIComponent(field("role"))}`,
        { method: "DELETE" },
      );
      if (answer.status === 204) return { intent, ok: "Offer withdrawn." };
      break;
    case "remove":
      answer = await callApi(
        request,
        context,
        `${base}/members/${encodeURIComponent(field("userId"))}`,
        { method: "DELETE" },
      );
      if (answer.status === 204) return { intent, ok: "Removed from the organization." };
      break;
    case "rename": {
      const name = field("name");
      const slug = field("slug");
      const problem = nameProblem(name);
      if (problem)
        return { intent, fieldErrors: { name: nameProblemCopy(problem, "organization") } };
      if (!HANDLE.test(slug)) {
        return {
          intent,
          fieldErrors: {
            slug: "Use lowercase letters, numbers and single hyphens for the handle.",
          },
        };
      }
      const changes = {
        ...(name !== field("currentName") ? { name } : {}),
        ...(slug !== field("currentSlug") ? { slug } : {}),
      };
      if (Object.keys(changes).length === 0) {
        return { intent, error: "Change the name or the handle first." };
      }
      answer = await callApi(request, context, base, { method: "PATCH", body: changes });
      if (answer.status === 200) return { intent, ok: "Organization saved." };
      if (answer.status === 409) {
        return { intent, fieldErrors: { slug: refusalCopy(intent, answer) } };
      }
      const refused = refusedNameProblem(answer.body);
      if (refused) {
        return { intent, fieldErrors: { name: nameProblemCopy(refused, "organization") } };
      }
      break;
    }
    case "delete":
      answer = await callApi(request, context, base, { method: "DELETE" });
      if (answer.status === 204) {
        return redirectDocument(
          `/auth/login?${new URLSearchParams({ return_to: "/app/projects" })}`,
        );
      }
      break;
  }
  if (answer.status === 401) expectOk(request, answer);
  return { intent, error: refusalCopy(intent, answer) };
}

function fieldErrorsFor(result: unknown, intent: Intent): SettingsResult["fieldErrors"] {
  if (typeof result !== "object" || result === null) return undefined;
  if (Reflect.get(result, "intent") !== intent) return undefined;
  const errors: unknown = Reflect.get(result, "fieldErrors");
  if (typeof errors !== "object" || errors === null) return undefined;
  const text = (name: string): string | undefined => {
    const value: unknown = Reflect.get(errors, name);
    return typeof value === "string" ? value : undefined;
  };
  return { email: text("email"), name: text("name"), slug: text("slug") };
}

function ActionResult({ result, intent }: { result: unknown; intent: Intent }): ReactNode {
  if (typeof result !== "object" || result === null) return null;
  if (Reflect.get(result, "intent") !== intent) return null;
  const error: unknown = Reflect.get(result, "error");
  const ok: unknown = Reflect.get(result, "ok");
  if (typeof error === "string") return <Notice tone="danger">{error}</Notice>;
  if (typeof ok === "string") return <Notice tone="ok">{ok}</Notice>;
  return null;
}

/** One person on the roster, with every role they hold, highest tier first. */
export interface Person {
  userId: string;
  name: string;
  email: string | null;
  roles: string[];
}

const TIER_ORDER = ["owner", "admin", "member"];

function tierRank(role: string): number {
  const index = TIER_ORDER.indexOf(role);
  return index === -1 ? TIER_ORDER.length : index;
}

/** The accepted roster rows folded into one entry per person. */
export function peopleOf(members: readonly Member[]): Person[] {
  const people = new Map<string, Person>();
  for (const member of members) {
    if (member.acceptedAt === null) continue;
    const person = people.get(member.userId) ?? {
      userId: member.userId,
      name: member.name,
      email: member.email,
      roles: [],
    };
    person.roles.push(member.role);
    people.set(member.userId, person);
  }
  return [...people.values()].map((person) => ({
    ...person,
    roles: [...person.roles].sort((one, other) => tierRank(one) - tierRank(other)),
  }));
}

export default function Settings({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const workspace = useWorkspace();
  const inviteForm = useFocusFirstInvalid(actionData);
  const renameForm = useFocusFirstInvalid(actionData);
  if (loaderData.organizationId === null) {
    return (
      <>
        <PageHeader title="Settings" />
        <EmptyState
          title="No organization chosen"
          description="Pick an organization from the list, or create one, to manage its team."
          action={<ButtonLink to="/app/organizations/new">New organization</ButtonLink>}
        />
      </>
    );
  }
  const { me, members, invitations, offers, roleOptions } = loaderData;
  const manager = invitations !== null;
  const organization = workspace.activeOrganization;
  const owner = organization?.roles.includes("owner") === true;
  const people = peopleOf(members);
  const inviteErrors = fieldErrorsFor(actionData, "invite");
  const renameErrors = fieldErrorsFor(actionData, "rename");
  return (
    <>
      <PageHeader title="Settings" description={organization?.name} />
      <Panel label="Members">
        <h2 className="text-lg font-semibold">Members</h2>
        <ActionResult result={actionData} intent="remove" />
        <ul className="divide-y divide-border">
          {people.map((person) => (
            <li
              key={person.userId}
              className="flex flex-wrap items-center justify-between gap-3 py-4"
            >
              <div>
                <p className="font-medium">
                  {person.name}
                  {person.userId === me ? " (you)" : ""}
                </p>
                <p className="text-sm text-ink-muted">
                  {[
                    person.email,
                    person.roles.map((role) => roleName(role, roleOptions)).join(", "),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {manager && person.userId !== me ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    to={`/app/settings/members/${encodeURIComponent(person.userId)}`}
                    aria-label={`App access for ${person.name}`}
                    className="text-sm text-accent underline underline-offset-2"
                  >
                    App access
                  </Link>
                  {!person.roles.includes("owner") || owner ? (
                    <ConfirmAction
                      id={`remove-${person.userId}`}
                      label={`Remove ${person.name}`}
                      title={`Remove ${person.name}?`}
                      description={`They lose every role they hold in ${organization?.name ?? "this organization"} right away. You can invite them again later.`}
                      confirmLabel="Remove member"
                      fields={{ userId: person.userId, intent: "remove" }}
                    />
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Panel>
      {manager ? (
        <Panel label="Invitations">
          <h2 className="text-lg font-semibold">Invite a teammate</h2>
          <ActionResult result={actionData} intent="invite" />
          <Form method="post" ref={inviteForm} className="flex flex-wrap items-end gap-4">
            <div className="min-w-64 flex-1">
              <TextField
                label="Email address"
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="off"
                error={inviteErrors?.email}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="invite-role" className="block text-sm font-medium">
                Role
              </label>
              <select
                id="invite-role"
                name="role"
                defaultValue="member"
                className="border-control-border block min-h-10 rounded-md border bg-surface px-3"
              >
                {(roleOptions ?? [])
                  .filter((option) => option.id === undefined && (owner || option.slug !== "owner"))
                  .map((option) => (
                    <option key={option.slug} value={option.slug}>
                      {option.name}
                    </option>
                  ))}
              </select>
            </div>
            <SubmitButton name="intent" value="invite">
              Send invitation
            </SubmitButton>
          </Form>
          <ActionResult result={actionData} intent="withdraw" />
          <ActionResult result={actionData} intent="withdraw-offer" />
          {invitations.length === 0 && !offers?.length ? (
            <p className="text-ink-muted">No open invitations.</p>
          ) : (
            <ul className="divide-y divide-border">
              {(offers ?? []).map((offer) => {
                const who = offer.email ?? offer.name;
                const role = roleName(offer.role, roleOptions);
                return (
                  <li
                    key={offer.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-4"
                  >
                    <span>
                      {offer.name}
                      {offer.email ? ` (${offer.email})` : ""} · {role} · Not joined yet
                    </span>
                    <ConfirmAction
                      id={`withdraw-offer-${offer.id}`}
                      label={`Withdraw the ${role} offer to ${who}`}
                      title={`Withdraw the ${role} offer to ${who}?`}
                      description="They can no longer accept it. You can invite them again later."
                      confirmLabel="Withdraw offer"
                      fields={{ userId: offer.userId, role: offer.role, intent: "withdraw-offer" }}
                    />
                  </li>
                );
              })}
              {invitations.map((invitation) => (
                <li
                  key={invitation.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                >
                  <span>
                    {invitation.email} · {roleName(invitation.role, roleOptions)}
                    {invitation.expired ? " · Expired" : ""}
                  </span>
                  <ConfirmAction
                    id={`withdraw-${invitation.id}`}
                    label={`Withdraw the invitation to ${invitation.email}`}
                    title={`Withdraw the invitation to ${invitation.email}?`}
                    description="The link they were sent stops working. You can invite them again later."
                    confirmLabel="Withdraw invitation"
                    fields={{ invitationId: invitation.id, intent: "withdraw" }}
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}
      <Panel label="Organization">
        <h2 className="text-lg font-semibold">Organization</h2>
        {manager ? (
          <>
            <ActionResult result={actionData} intent="rename" />
            <Form method="post" ref={renameForm} className="space-y-4">
              <input type="hidden" name="currentName" value={organization?.name ?? ""} />
              <input type="hidden" name="currentSlug" value={organization?.slug ?? ""} />
              <TextField
                label="Organization name"
                name="name"
                required
                maxLength={NAME_LIMIT}
                defaultValue={organization?.name}
                error={renameErrors?.name}
              />
              <TextField
                label="Handle"
                name="slug"
                required
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                autoComplete="off"
                hint="Lowercase letters, numbers and single hyphens."
                defaultValue={organization?.slug}
                error={renameErrors?.slug}
              />
              <SubmitButton variant="outline" name="intent" value="rename">
                Save changes
              </SubmitButton>
            </Form>
          </>
        ) : (
          <dl className="grid gap-2 sm:grid-cols-[8rem_1fr]">
            <dt className="font-medium">Name</dt>
            <dd className="break-words text-ink-muted">{organization?.name}</dd>
            <dt className="font-medium">Handle</dt>
            <dd className="break-words text-ink-muted">{organization?.slug}</dd>
          </dl>
        )}
        {owner ? (
          <>
            <ActionResult result={actionData} intent="delete" />
            <ConfirmAction
              id="delete"
              label="Delete organization"
              title={`Delete ${organization?.name ?? "this organization"}?`}
              description="Its members lose access, its invitations stop working, and this cannot be undone."
              confirmLabel="Delete organization"
              fields={{ intent: "delete" }}
            />
          </>
        ) : null}
      </Panel>
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
