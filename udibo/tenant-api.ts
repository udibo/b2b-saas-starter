/**
 * The tenant-host calls this app makes with the signed-in person's own access
 * token. Everything here lives on `{UDIBO_ISSUER}` — your tenant's own host —
 * answers for the caller and nobody else, and needs no scope, no dashboard
 * access and no machine credential of yours: the person's token is the whole
 * authority, which is why every function takes an `authorization` header value
 * and none takes a user id.
 *
 * The reads ({@linkcode listMemberships}, {@linkcode checkPermissions}) raise
 * {@linkcode TenantApiError} on anything but a `200`, because nothing but a
 * broken integration produces one there.
 *
 * The organization calls — including the invitee's own two,
 * {@linkcode listOffers} and {@linkcode acceptOffer} — are different, and
 * {@linkcode TenantWrite} is why. A
 * refusal the **caller** can cause — a slug already taken, an address already
 * offered that role, an organization they do not manage, a machine credential
 * with nobody to act as: `400`, `403`, `404`, `409` and `429` — is a value your
 * screens render. Anything else means this app is wrong about the tenant, and
 * is raised as {@linkcode TenantApiError} for the API to turn into a `502`.
 *
 * @module
 */

import { UDIBO_ISSUER } from "@/config.ts";

/** One membership, exactly as `GET /api/memberships` reports it. */
export interface Membership {
  org_id: string;
  org_slug: string;
  name: string;
  /**
   * The roles held there, **unexpanded** — an owner comes back as `["owner"]`
   * alone, so `roles.includes("admin")` denies the owner. Ask `/api/check`
   * rather than reading tiers out of this array.
   */
  roles: string[];
}

/** One organization, as the tenant's own organization API reports it. */
export interface Organization {
  id: string;
  slug: string;
  name: string;
}

/**
 * One membership grant of an organization, with the person's name and address
 * folded in. `acceptedAt` is `null` while the offer is still outstanding, and a
 * pending grant confers nothing.
 */
export interface OrganizationMember {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string | null;
  acceptedAt: string | null;
}

/**
 * What an invitation wrote. The **address** decides which, never the caller: an
 * address that already has an account in your tenant gets a pending membership
 * waiting to be claimed, an unknown one a pre-subject invitation that expires.
 * Either way nothing is conferred until the invitee accepts — on this app's own
 * `/invitation` landing, or on your tenant's hosted page when no home URL sends
 * them here.
 */
export type InviteOutcome =
  | { status: "membership"; membership: { id: string; role: string } }
  | { status: "invitation"; invitation: { id: string; role: string } };

/** One offer waiting for the caller, named the way a person reads it. */
export interface PendingOffer {
  id: string;
  organizationName: string;
  roleName: string;
}

/** What is waiting for the caller, and what is being kept from them. */
export interface OfferListing {
  offers: PendingOffer[];
  /**
   * The caller's address while it is still unverified. Invitations sent to it
   * stay hidden until they verify it, so a landing page that ignores this
   * field tells somebody there is nothing waiting when there is.
   */
  unverifiedEmail: string | null;
}

/**
 * What accepting did. Every one of these is a `200` — they are outcomes to
 * show the person, not errors, and holding the id is never enough:
 *
 * - `accepted` — the offer converted; `membership` is the row it became.
 * - `wrong-account` — the caller holds a different address than the one
 *   invited, or holds it unverified.
 * - `expired` — the invitation aged out.
 * - `invalid` — no open offer with that id for this person, already spent, or
 *   its organization is no longer live. A malformed id lands here too.
 */
export type AcceptOutcome =
  | {
    status: "accepted";
    membership: { id: string; organizationId: string; role: string };
  }
  | { status: "invalid" | "expired" | "wrong-account" };

/**
 * A pre-subject invitation: an offer to an address that had no account when it
 * was made. It expires; an aged-out one keeps its slot until withdrawn, so a
 * roster shows it as expired rather than dropping it.
 */
export interface OrganizationInvitation {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
}

/**
 * One role an invitation may offer, as the tenant names it: the built-in tiers
 * and your own application roles. An application role carries the `id` that
 * {@linkcode grantMemberRole} takes; a built-in tier is a constant with no row
 * and carries none, so it is a slug for offers and nothing to grant.
 */
export interface RoleOption {
  id?: string;
  slug: string;
  name: string;
}

/**
 * One application role a member holds inside an organization. `id` is what
 * {@linkcode revokeMemberRole} takes; a built-in role another surface placed
 * there has no row, so `id` is `null` and `builtInRole` is the slug to revoke
 * it by instead. `organizationId` is set when the role is one the
 * organization defined for itself, which `member-roles` never lists.
 */
export interface HeldRole {
  id: string | null;
  builtInRole: string | null;
  organizationId: string | null;
  slug: string;
  name: string;
  permissions: string[];
}

/** An application-role grant inside an organization, as the tenant stored it. */
export interface RoleAssignment {
  id: string;
  subjectId: string;
  roleId: string | null;
  builtInRole: string | null;
  scopeType: string;
  scopeId: string;
}

/** A refusal the caller caused, for this app to render as an answer. */
export interface TenantRefusal {
  status: number;
  /**
   * The tenant's own sentence, for logs and for a developer reading the
   * answer — not for the screen, since it names ids, tenants and grants. It
   * never says which organizations exist: below the read tier every refusal is
   * the same `404`, whether the id was malformed, unknown, another tenant's, or
   * simply one the caller does not belong to.
   */
  detail: string;
}

/** What an organization call answers: the value, or the refusal. */
export type TenantWrite<T> =
  | { ok: true; value: T }
  | { ok: false; refusal: TenantRefusal };

/** Raised when a tenant call did not answer as documented. */
export class TenantApiError extends Error {
  constructor(endpoint: string, status: number) {
    super(`${endpoint} answered ${status}`);
    this.name = "TenantApiError";
  }
}

const CALLER_CAUSED = new Set([400, 403, 404, 409, 429]);

interface Page<T> {
  data: T[];
  cursors: { next: string | null; prev: string | null };
  hasMore: boolean;
}

function detailIn(text: string, fallback: string): string {
  try {
    const problem = JSON.parse(text) as { detail?: unknown };
    return typeof problem.detail === "string" ? problem.detail : fallback;
  } catch {
    return fallback;
  }
}

async function answered<T>(
  method: string,
  path: string,
  authorization: string,
  body?: unknown,
): Promise<TenantWrite<T>> {
  const response = await fetch(`${UDIBO_ISSUER}${path}`, {
    method,
    headers: body === undefined
      ? { authorization }
      : { authorization, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.ok) {
    return {
      ok: true,
      value: response.status === 204
        ? undefined as T
        : await response.json() as T,
    };
  }
  const text = await response.text();
  if (!CALLER_CAUSED.has(response.status)) {
    throw new TenantApiError(`${method} ${path}`, response.status);
  }
  return {
    ok: false,
    refusal: {
      status: response.status,
      detail: detailIn(text, `${method} ${path} answered ${response.status}`),
    },
  };
}

/**
 * Every organization the caller belongs to, following the cursor to the end.
 * Accepted memberships only, 100 per page.
 *
 * @throws {TenantApiError} when the tenant does not answer `200`
 */
export async function listMemberships(
  authorization: string,
): Promise<Membership[]> {
  const found: Membership[] = [];
  let cursor: string | null = null;
  do {
    const url = new URL("/api/memberships", UDIBO_ISSUER);
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await fetch(url, { headers: { authorization } });
    if (!response.ok) {
      await response.body?.cancel();
      throw new TenantApiError("GET /api/memberships", response.status);
    }
    const page = await response.json() as {
      memberships: Membership[];
      cursor: string | null;
    };
    found.push(...page.memberships);
    cursor = page.cursor;
  } while (cursor);
  return found;
}

/**
 * Asks the tenant, live, whether the caller holds these permissions on this
 * resource. This is the answer the `permissions` claim cannot give: it carries
 * at most one organization's — the one it resolved for, not necessarily the one
 * you are asking about — and resource grants never ride a credential at all.
 *
 * @throws {TenantApiError} when the tenant does not answer `200`
 */
export async function checkPermissions(
  authorization: string,
  permissions: string[],
  resource?: { type: string; id: string },
): Promise<Record<string, boolean>> {
  const response = await fetch(`${UDIBO_ISSUER}/api/check`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(
      resource ? { permissions, resource } : { permissions },
    ),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new TenantApiError("POST /api/check", response.status);
  }
  const { results } = await response.json() as {
    results: Record<string, boolean>;
  };
  return results;
}

/**
 * Creates an organization and the caller's accepted `owner` membership of it in
 * one write, so there is never an organization nobody manages. Open to any
 * signed-in person of your tenant: no tenant policy narrows it today, so a
 * product that admits only some people to this enforces that in its own screens
 * and its own backend.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function createOrganization(
  authorization: string,
  input: { name: string; slug: string },
): Promise<TenantWrite<Organization>> {
  return answered<Organization>(
    "POST",
    "/api/organizations",
    authorization,
    input,
  );
}

/**
 * Offers a role in the organization to an email address, as the caller. The
 * tenant emails the invitee either way, and refuses with the `404` an unknown
 * organization gets unless the caller's own accepted membership there is
 * `owner` or `admin`; offering `owner` itself additionally requires the caller
 * to hold it, and is refused `403`.
 *
 * Accepting is the invitee's own act on your tenant's `/organization-invite`
 * page: no API accepts an offer for them. Pass `return_to` — an absolute URL on
 * an origin you registered a redirect URI for — and the emailed link brings the
 * invitee back there once they accept; the tenant validates it when the offer
 * is written and refuses `400` under `return_to` rather than storing a
 * destination it would not honour.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function inviteToOrganization(
  authorization: string,
  organizationId: string,
  input: { email: string; role: string; return_to?: string },
): Promise<TenantWrite<InviteOutcome>> {
  return answered<InviteOutcome>(
    "POST",
    `/api/organizations/${encodeURIComponent(organizationId)}/invitations`,
    authorization,
    input,
  );
}

/**
 * The organization's members, following the cursor to the end. Readable with an
 * accepted membership of **any** tier, so a plain member sees the roster a
 * manager sees — and somebody who belongs to it at no tier gets the same `404`
 * an unknown id gets.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function listOrganizationMembers(
  authorization: string,
  organizationId: string,
): Promise<TenantWrite<OrganizationMember[]>> {
  return everyPage<OrganizationMember>(
    authorization,
    `/api/organizations/${encodeURIComponent(organizationId)}/members`,
  );
}

async function everyPage<T>(
  authorization: string,
  path: string,
  query: URLSearchParams = new URLSearchParams(),
): Promise<TenantWrite<T[]>> {
  const found: T[] = [];
  let cursor: string | null = null;
  do {
    const params = new URLSearchParams(query);
    if (cursor) params.set("cursor", cursor);
    const search = params.size > 0 ? `?${params}` : "";
    const page: TenantWrite<Page<T>> = await answered<Page<T>>(
      "GET",
      `${path}${search}`,
      authorization,
    );
    if (!page.ok) return page;
    found.push(...page.value.data);
    cursor = page.value.hasMore ? page.value.cursors.next : null;
  } while (cursor);
  return { ok: true, value: found };
}

function organizationPath(organizationId: string, rest = ""): string {
  return `/api/organizations/${encodeURIComponent(organizationId)}${rest}`;
}

/**
 * Renames the organization or changes its handle, as the caller. The tenant
 * refuses with the `404` an unknown organization gets unless the caller's own
 * accepted membership there is `owner` or `admin`, and with `409` when the new
 * handle is already taken in your tenant.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function updateOrganization(
  authorization: string,
  organizationId: string,
  input: { name?: string; slug?: string },
): Promise<TenantWrite<Organization>> {
  return answered<Organization>(
    "PATCH",
    organizationPath(organizationId),
    authorization,
    input,
  );
}

/**
 * Deletes the organization, as the caller. Owner tier only: an `admin` is
 * refused `403`, anybody below the manager tier the uniform `404`, and an
 * organization that still holds a role on something in your tenant `409`.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function deleteOrganization(
  authorization: string,
  organizationId: string,
): Promise<TenantWrite<void>> {
  return answered<void>(
    "DELETE",
    organizationPath(organizationId),
    authorization,
  );
}

/**
 * The roles an invitation to the organization may name — the built-in tiers
 * and your application roles, by slug and name, each application role with the
 * id {@linkcode grantMemberRole} takes. Managers only: below `owner`
 * or `admin` the tenant answers the same `404` an unknown organization gets.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function listMemberRoles(
  authorization: string,
  organizationId: string,
): Promise<TenantWrite<RoleOption[]>> {
  return answered<RoleOption[]>(
    "GET",
    organizationPath(organizationId, "/member-roles"),
    authorization,
  );
}

/**
 * Ends one `(organization, role, person)` grant, as the caller. A person holds
 * one row per role, and any remaining row keeps them a member, so removing a
 * person means revoking every role the roster lists for them — which is what
 * this app's `DELETE /api/organizations/:id/members/:userId` does. The tenant
 * refuses the organization's last owner with `409`, and revoking `owner`
 * additionally requires the caller to hold it, refused `403`. Managers only,
 * else the uniform `404`.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function revokeMembership(
  authorization: string,
  organizationId: string,
  userId: string,
  role: string,
): Promise<TenantWrite<void>> {
  return answered<void>(
    "DELETE",
    organizationPath(
      organizationId,
      `/members/${encodeURIComponent(userId)}/${encodeURIComponent(role)}`,
    ),
    authorization,
  );
}

/**
 * The application roles a member holds inside this organization — not their
 * membership tiers, which the roster lists, and not roles held tenant-wide or
 * in another organization. Managers only; a plain member, a pending member, a
 * non-member and an unknown user all answer the same `404`.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function listMemberAppRoles(
  authorization: string,
  organizationId: string,
  userId: string,
): Promise<TenantWrite<HeldRole[]>> {
  return answered<HeldRole[]>(
    "GET",
    organizationPath(
      organizationId,
      `/members/${encodeURIComponent(userId)}/roles`,
    ),
    authorization,
  );
}

/**
 * Grants one of your application roles, by its id, to a member who has already
 * accepted, counting inside this organization only. Managers only; a pending
 * member, a non-member, an unknown user and a role the organization cannot see
 * all answer the same `404`.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function grantMemberRole(
  authorization: string,
  organizationId: string,
  userId: string,
  roleId: string,
): Promise<TenantWrite<RoleAssignment>> {
  return answered<RoleAssignment>(
    "POST",
    organizationPath(
      organizationId,
      `/members/${encodeURIComponent(userId)}/roles`,
    ),
    authorization,
    { roleId },
  );
}

/**
 * Takes an application role a member holds in this organization away again.
 * Managers only; a role the member does not hold here answers `404`.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function revokeMemberRole(
  authorization: string,
  organizationId: string,
  userId: string,
  roleId: string,
): Promise<TenantWrite<void>> {
  return answered<void>(
    "DELETE",
    organizationPath(
      organizationId,
      `/members/${encodeURIComponent(userId)}/roles/${
        encodeURIComponent(roleId)
      }`,
    ),
    authorization,
  );
}

/**
 * The organization's open invitations to addresses that had no account when
 * they were invited, following the cursor to the end: unaccepted ones, expired
 * included, since an aged-out offer keeps its slot until it is withdrawn. An
 * offer to an address that already has an account is a pending membership row
 * instead, which neither this nor the roster lists. Managers only, else the
 * uniform `404`.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function listOrganizationInvitations(
  authorization: string,
  organizationId: string,
): Promise<TenantWrite<OrganizationInvitation[]>> {
  return everyPage<OrganizationInvitation>(
    authorization,
    organizationPath(organizationId, "/invitations"),
    new URLSearchParams({ status: "unaccepted" }),
  );
}

/**
 * Withdraws an open invitation, freeing its address to be invited again.
 * Managers only; an invitation that is not this organization's open one
 * answers `404`.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function withdrawInvitation(
  authorization: string,
  organizationId: string,
  invitationId: string,
): Promise<TenantWrite<void>> {
  return answered<void>(
    "DELETE",
    organizationPath(
      organizationId,
      `/invitations/${encodeURIComponent(invitationId)}`,
    ),
    authorization,
  );
}

/**
 * The offers waiting for the caller — invitations to the address their account
 * has **verified**, plus the pending grants they are already the subject of,
 * each naming its organization and role. This is what your tenant's own hosted
 * invitation page lists, answered for the person whose token you forward, so
 * your landing page renders the same set rather than a second opinion.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function listOffers(
  authorization: string,
): Promise<TenantWrite<OfferListing>> {
  return answered<OfferListing>(
    "GET",
    "/api/organizations/offers",
    authorization,
  );
}

/**
 * Accepts one offer as the caller. The binding is to the person, never to the
 * link: an invitation converts only for the verified holder of its address, a
 * pending grant only for its own subject, either only into a live organization.
 * A refused offer is left unspent and comes back as an {@linkcode AcceptOutcome}
 * status your screens render — a `200`, not an error.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the caller
 * cannot cause
 */
export function acceptOffer(
  authorization: string,
  offerId: string,
): Promise<TenantWrite<AcceptOutcome>> {
  return answered<AcceptOutcome>(
    "POST",
    `/api/organizations/offers/${encodeURIComponent(offerId)}/accept`,
    authorization,
  );
}
