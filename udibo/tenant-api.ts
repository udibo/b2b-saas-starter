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

/** A refusal the caller caused, for this app to render as an answer. */
export interface TenantRefusal {
  status: number;
  /**
   * The tenant's own sentence, safe to show the person. It never says which
   * organizations exist: below the read tier every refusal is the same `404`,
   * whether the id was malformed, unknown, another tenant's, or simply one the
   * caller does not belong to.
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

interface MemberPage {
  data: OrganizationMember[];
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
  if (response.ok) return { ok: true, value: await response.json() as T };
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
export async function listOrganizationMembers(
  authorization: string,
  organizationId: string,
): Promise<TenantWrite<OrganizationMember[]>> {
  const found: OrganizationMember[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const page: TenantWrite<MemberPage> = await answered<MemberPage>(
      "GET",
      `/api/organizations/${
        encodeURIComponent(organizationId)
      }/members${query}`,
      authorization,
    );
    if (!page.ok) return page;
    found.push(...page.value.data);
    cursor = page.value.hasMore ? page.value.cursors.next : null;
  } while (cursor);
  return { ok: true, value: found };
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
