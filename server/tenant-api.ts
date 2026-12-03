/**
 * The calls this app makes to your tenant's own host with the signed-in
 * person's access token. Each answers for that person and nobody else, and
 * needs no scope, dashboard access or machine credential: the person's token
 * is the whole authority, so every call takes an `Authorization` header value
 * and none takes a user id.
 *
 * The reads (`memberships`, `check`) throw {@linkcode TenantApiError} on
 * anything but a 200. The organization calls return a refusal the caller can
 * cause (400, 403, 404, 409, 429) as a value the screens render, and throw on
 * anything else.
 *
 * @module
 */

/** One accepted membership, as `GET /api/memberships` reports it. `roles` is unexpanded: an owner is `["owner"]`. */
export interface Membership {
  org_id: string;
  org_slug: string;
  name: string;
  roles?: string[];
  step_up_required?: boolean;
}

/** One organization, as the organization API reports it. */
export interface Organization {
  id: string;
  slug: string;
  name: string;
}

/** One membership grant, with the person's name and address. `acceptedAt` is `null` while pending. */
export interface OrganizationMember {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string | null;
  acceptedAt: string | null;
}

/** What an invitation wrote: a pending membership for a known address, an invitation for an unknown one. */
export type InviteOutcome =
  | { status: "membership"; membership: { id: string; role: string } }
  | { status: "invitation"; invitation: { id: string; role: string } };

/** One offer waiting for the caller. */
export interface PendingOffer {
  id: string;
  organizationName: string;
  roleName: string;
}

/** What is waiting for the caller. Invitations to an unverified address stay hidden until it is verified. */
export interface OfferListing {
  offers: PendingOffer[];
  unverifiedEmail: string | null;
}

/** What accepting did. Every outcome is a 200 for the page to show, not an error. */
export type AcceptOutcome =
  | { status: "accepted"; membership: { id: string; organizationId: string; role: string } }
  | { status: "invalid" | "expired" | "wrong-account" };

/** An offer to an address that had no account; an expired one keeps its slot until withdrawn. */
export interface OrganizationInvitation {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
}

/** A role an invitation may offer. Application roles carry the `id` a grant takes; built-in tiers do not. */
export interface RoleOption {
  id?: string;
  slug: string;
  name: string;
}

/** An application role a member holds inside one organization. */
export interface HeldRole {
  id: string | null;
  builtInRole: string | null;
  organizationId: string | null;
  slug: string;
  name: string;
  permissions: string[];
}

/** An application-role grant, as the tenant stored it. */
export interface RoleAssignment {
  id: string;
  subjectId: string;
  roleId: string | null;
  builtInRole: string | null;
  scopeType: string;
  scopeId: string;
}

/** A refusal the caller caused. `detail` is the tenant's sentence, for developers and logs, never the screen. */
export interface TenantRefusal {
  status: 400 | 403 | 404 | 409 | 429;
  detail: string;
}

/** What an organization call answers: the value, or the refusal. */
export type TenantResult<T> = { ok: true; value: T } | { ok: false; refusal: TenantRefusal };

/** Thrown when a tenant call did not answer as documented; the API answers 502. */
export class TenantApiError extends Error {
  constructor(endpoint: string, status: number) {
    super(`${endpoint} answered ${status}`);
    this.name = "TenantApiError";
  }
}

/** Thrown when the tenant refuses an access question for now (429); the API answers 429 with the same `Retry-After`. */
export class TenantCheckRefusedError extends TenantApiError {
  retryAfter: string | undefined;
  constructor(endpoint: string, retryAfter: string | null) {
    super(endpoint, 429);
    this.name = "TenantCheckRefusedError";
    this.retryAfter =
      retryAfter !== null && /^[0-9]{1,9}$/.test(retryAfter) ? retryAfter : undefined;
  }
}

const CALLER_CAUSED: readonly number[] = [400, 403, 404, 409, 429];

function isCallerCaused(status: number): status is TenantRefusal["status"] {
  return CALLER_CAUSED.includes(status);
}

async function documented<T>(response: Response): Promise<T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the shape the tenant's organization API documents (/docs/identity/organizations)
  return (await response.json()) as T;
}

interface Page<T> {
  data: T[];
  cursors: { next: string | null; prev: string | null };
  hasMore: boolean;
}

function detailIn(text: string, fallback: string): string {
  try {
    const problem: unknown = JSON.parse(text);
    const detail: unknown =
      typeof problem === "object" && problem !== null ? Reflect.get(problem, "detail") : null;
    return typeof detail === "string" ? detail : fallback;
  } catch {
    return fallback;
  }
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

/** The tenant-host calls, bound to one issuer. */
export interface TenantApi {
  /** Every organization the caller has accepted, following the cursor to the end. */
  memberships(authorization: string): Promise<Membership[]>;
  /** Asks the tenant, live, whether the caller holds `permissions` on `resource`. */
  check(
    authorization: string,
    permissions: string[],
    resource?: { type: string; id: string },
  ): Promise<Record<string, boolean>>;
  createOrganization(
    authorization: string,
    input: { name: string; slug: string },
  ): Promise<TenantResult<Organization>>;
  updateOrganization(
    authorization: string,
    organizationId: string,
    input: { name?: string; slug?: string },
  ): Promise<TenantResult<Organization>>;
  deleteOrganization(authorization: string, organizationId: string): Promise<TenantResult<void>>;
  members(
    authorization: string,
    organizationId: string,
  ): Promise<TenantResult<OrganizationMember[]>>;
  /**
   * The offers made to people who already have an account and have not
   * accepted (`acceptedAt: null`). Needs an `owner` or `admin` membership; a
   * plain member is refused 404. Withdraw one with {@linkcode TenantApi.revokeMembership}.
   */
  pendingMembers(
    authorization: string,
    organizationId: string,
  ): Promise<TenantResult<OrganizationMember[]>>;
  invite(
    authorization: string,
    organizationId: string,
    input: { email: string; role: string; return_to?: string },
  ): Promise<TenantResult<InviteOutcome>>;
  invitations(
    authorization: string,
    organizationId: string,
  ): Promise<TenantResult<OrganizationInvitation[]>>;
  withdrawInvitation(
    authorization: string,
    organizationId: string,
    invitationId: string,
  ): Promise<TenantResult<void>>;
  /** Withdraws an offer nobody has accepted; an accepted role is refused 409 and kept. */
  withdrawOffer(
    authorization: string,
    organizationId: string,
    userId: string,
    role: string,
  ): Promise<TenantResult<void>>;
  revokeMembership(
    authorization: string,
    organizationId: string,
    userId: string,
    role: string,
  ): Promise<TenantResult<void>>;
  /**
   * The roles a manager may offer here, narrowed to those conferring one of
   * `permissions`; with no keys, every one (the tenant reads an absent filter as
   * none, and refuses an empty key).
   */
  memberRoleOptions(
    authorization: string,
    organizationId: string,
    permissions: readonly string[],
  ): Promise<TenantResult<RoleOption[]>>;
  memberAppRoles(
    authorization: string,
    organizationId: string,
    userId: string,
  ): Promise<TenantResult<HeldRole[]>>;
  grantMemberRole(
    authorization: string,
    organizationId: string,
    userId: string,
    roleId: string,
  ): Promise<TenantResult<RoleAssignment>>;
  revokeMemberRole(
    authorization: string,
    organizationId: string,
    userId: string,
    roleId: string,
  ): Promise<TenantResult<void>>;
  offers(authorization: string): Promise<TenantResult<OfferListing>>;
  acceptOffer(authorization: string, offerId: string): Promise<TenantResult<AcceptOutcome>>;
}

/** The {@linkcode TenantApi} on `issuer`, your tenant's own host. */
export function createTenantApi(issuer: string): TenantApi {
  async function send(
    method: string,
    path: string,
    authorization: string,
    body?: unknown,
  ): Promise<{ ok: true; response: Response } | { ok: false; refusal: TenantRefusal }> {
    const response = await fetch(`${issuer}${path}`, {
      method,
      headers:
        body === undefined
          ? { authorization }
          : { authorization, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.ok) return { ok: true, response };
    const text = await response.text();
    if (!isCallerCaused(response.status)) {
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

  async function answered<T>(
    method: string,
    path: string,
    authorization: string,
    body?: unknown,
  ): Promise<TenantResult<T>> {
    const sent = await send(method, path, authorization, body);
    return sent.ok ? { ok: true, value: await documented<T>(sent.response) } : sent;
  }

  async function answeredEmpty(
    method: string,
    path: string,
    authorization: string,
  ): Promise<TenantResult<void>> {
    const sent = await send(method, path, authorization);
    if (!sent.ok) return sent;
    await sent.response.body?.cancel();
    return { ok: true, value: undefined };
  }

  async function everyPage<T>(
    authorization: string,
    path: string,
    query: Record<string, string> = {},
  ): Promise<TenantResult<T[]>> {
    const found: T[] = [];
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams(query);
      if (cursor) params.set("cursor", cursor);
      const search = params.size > 0 ? `?${params}` : "";
      const page: TenantResult<Page<T>> = await answered<Page<T>>(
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

  const organization = (id: string, rest = ""): string =>
    `/api/organizations/${segment(id)}${rest}`;

  return {
    async memberships(authorization) {
      const found: Membership[] = [];
      let cursor: string | null = null;
      do {
        const url = new URL("/api/memberships", issuer);
        if (cursor) url.searchParams.set("cursor", cursor);
        const response = await fetch(url, { headers: { authorization } });
        if (!response.ok) {
          await response.body?.cancel();
          throw new TenantApiError("GET /api/memberships", response.status);
        }
        const page = await documented<{ memberships: Membership[]; cursor: string | null }>(
          response,
        );
        found.push(...page.memberships);
        cursor = page.cursor;
      } while (cursor);
      return found;
    },
    async check(authorization, permissions, resource) {
      const response = await fetch(`${issuer}/api/check`, {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        body: JSON.stringify(resource ? { permissions, resource } : { permissions }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429) {
          throw new TenantCheckRefusedError("POST /api/check", response.headers.get("retry-after"));
        }
        throw new TenantApiError("POST /api/check", response.status);
      }
      const { results } = await documented<{ results: Record<string, boolean> }>(response);
      return results;
    },
    createOrganization: (authorization, input) =>
      answered("POST", "/api/organizations", authorization, input),
    updateOrganization: (authorization, organizationId, input) =>
      answered("PATCH", organization(organizationId), authorization, input),
    deleteOrganization: (authorization, organizationId) =>
      answeredEmpty("DELETE", organization(organizationId), authorization),
    members: (authorization, organizationId) =>
      everyPage(authorization, organization(organizationId, "/members")),
    pendingMembers: (authorization, organizationId) =>
      everyPage(authorization, organization(organizationId, "/members"), { status: "pending" }),
    invite: (authorization, organizationId, input) =>
      answered("POST", organization(organizationId, "/invitations"), authorization, input),
    invitations: (authorization, organizationId) =>
      everyPage(authorization, organization(organizationId, "/invitations"), {
        status: "unaccepted",
      }),
    withdrawInvitation: (authorization, organizationId, invitationId) =>
      answeredEmpty(
        "DELETE",
        organization(organizationId, `/invitations/${segment(invitationId)}`),
        authorization,
      ),
    withdrawOffer: (authorization, organizationId, userId, role) =>
      answeredEmpty(
        "DELETE",
        organization(organizationId, `/offers/${segment(userId)}/${segment(role)}`),
        authorization,
      ),
    revokeMembership: (authorization, organizationId, userId, role) =>
      answeredEmpty(
        "DELETE",
        organization(organizationId, `/members/${segment(userId)}/${segment(role)}`),
        authorization,
      ),
    memberRoleOptions: (authorization, organizationId, permissions) => {
      const query = new URLSearchParams(permissions.map((key) => ["permission", key]));
      const search = query.size > 0 ? `?${query}` : "";
      return answered("GET", organization(organizationId, `/member-roles${search}`), authorization);
    },
    memberAppRoles: (authorization, organizationId, userId) =>
      answered(
        "GET",
        organization(organizationId, `/members/${segment(userId)}/roles`),
        authorization,
      ),
    grantMemberRole: (authorization, organizationId, userId, roleId) =>
      answered(
        "POST",
        organization(organizationId, `/members/${segment(userId)}/roles`),
        authorization,
        { roleId },
      ),
    revokeMemberRole: (authorization, organizationId, userId, roleId) =>
      answeredEmpty(
        "DELETE",
        organization(organizationId, `/members/${segment(userId)}/roles/${segment(roleId)}`),
        authorization,
      ),
    offers: (authorization) => answered("GET", "/api/organizations/offers", authorization),
    acceptOffer: (authorization, offerId) =>
      answered("POST", `/api/organizations/offers/${segment(offerId)}/accept`, authorization),
  };
}
