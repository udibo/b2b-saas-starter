/**
 * The invitation landing your tenant's invitation emails open when its
 * organization invitation URL is `{APP_ORIGIN}/invitation`. It decides three things on the server:
 *
 * - What the link names. An offer id is a uuid and nothing else; any other
 *   value is the `invalid` outcome and never something to accept, because the
 *   accept call is built from it.
 * - Who is asking. A link naming an offer needs a session, so a signed-out
 *   visitor goes through this app's own sign-in and comes back here. An
 *   outcome word needs none.
 * - Where to continue. The link's `return_to` was validated when the
 *   invitation was written and arrives as data, so this page checks it again:
 *   a path on this origin other than this page, or nothing.
 *
 * @module
 */

import type { ReactNode } from "react";
import { Form, redirect } from "react-router";

import { pageTitle } from "../brand.ts";
import { EmptyState, Notice, PageHeader, SubmitButton } from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { callApi, expectOk, signInRedirect } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import type { Route } from "./+types/invitation";

/** The query parameter that names an offer id or an outcome. */
export const INVITE_PARAM = "organization-invite";

/** The outcome words an accept answers with, and that a link may carry. */
export const INVITE_OUTCOMES = ["accepted", "invalid", "expired", "wrong-account"] as const;

/** One outcome word. */
export type InviteOutcome = (typeof INVITE_OUTCOMES)[number];

const OFFER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANDING_PATH = "/invitation";

const OUTCOME_SENTENCE: Record<InviteOutcome, string> = {
  accepted: "You're a member now. Continue to your team's workspace.",
  invalid: "This invitation is no longer available. It may have been used or withdrawn.",
  expired: "This invitation expired. Ask the person who invited you to send another.",
  "wrong-account":
    "Sign in with the invited email address and verify it, then open this link again.",
};

const UNLISTED =
  "This invitation is not available for your account. It may have been used or sent to someone else.";

interface PendingOffer {
  id: string;
  organizationName: string;
  roleName: string;
}

interface OfferListing {
  offers: PendingOffer[];
  unverifiedEmail: string | null;
}

interface InvitationData {
  offerId: string | null;
  outcome: InviteOutcome | null;
  continueTo: string | null;
  listing: OfferListing | null;
}

interface AcceptResult {
  outcome?: InviteOutcome;
  joined?: { organizationId: string; organizationName: string };
  error?: string;
}

function isOutcome(value: string): value is InviteOutcome {
  return (INVITE_OUTCOMES as readonly string[]).includes(value);
}

/** `value` when it is a path on `origin` other than this landing, else `null`. */
export function ownPath(value: string | null, origin: string): string | null {
  if (!value) return null;
  const url = URL.parse(value, origin);
  if (url === null || url.origin !== origin || url.pathname === LANDING_PATH) return null;
  const path = `${url.pathname}${url.search}`;
  return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") ? path : null;
}

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Your invitation") }];
}

export async function loader({ context, request }: Route.LoaderArgs): Promise<InvitationData> {
  const url = new URL(request.url);
  const named = url.searchParams.get(INVITE_PARAM) ?? "";
  const continueTo = ownPath(url.searchParams.get("return_to"), url.origin);
  if (!named) throw redirect(continueTo ?? "/app");
  const outcome = isOutcome(named) ? named : OFFER_ID.test(named) ? null : "invalid";
  if (outcome) return { offerId: null, outcome, continueTo, listing: null };
  if (!context.get(requestContext).session.isAuthenticated) throw signInRedirect(request);
  const listing = expectOk(request, await callApi<OfferListing>(request, context, "/api/offers"));
  return { offerId: named, outcome: null, continueTo, listing };
}

export async function action({ context, request }: Route.ActionArgs): Promise<AcceptResult> {
  const offerId = formText(await request.formData(), "offerId");
  const listing = expectOk(request, await callApi<OfferListing>(request, context, "/api/offers"));
  const offer = listing.offers.find((candidate) => candidate.id === offerId);
  if (!offer) return { error: UNLISTED };
  const answer = await callApi<{
    status?: string;
    membership?: { organizationId: string };
  }>(request, context, `/api/offers/${encodeURIComponent(offer.id)}/accept`, { method: "POST" });
  const status = answer.body?.status;
  if (answer.status !== 200 || !status || !isOutcome(status)) {
    if (answer.status === 401) expectOk(request, answer);
    return { error: "Could not accept this invitation. Please try again." };
  }
  const organizationId = answer.body.membership?.organizationId;
  return status === "accepted" && organizationId
    ? { outcome: status, joined: { organizationId, organizationName: offer.organizationName } }
    : { outcome: status };
}

function Outcome({
  outcome,
  continueTo,
  joined,
}: {
  outcome: InviteOutcome;
  continueTo: string | null;
  joined: AcceptResult["joined"] | undefined;
}): ReactNode {
  const params = joined
    ? new URLSearchParams({
        organization: joined.organizationId,
        return_to: continueTo ?? "/app/projects",
      })
    : null;
  return (
    <div className="space-y-4">
      <Notice tone={outcome === "accepted" ? "ok" : "info"}>{OUTCOME_SENTENCE[outcome]}</Notice>
      <p>
        <a
          className="font-medium text-accent underline underline-offset-2"
          href={params ? `/auth/login?${params}` : (continueTo ?? "/app")}
        >
          {joined ? `Continue to ${joined.organizationName}` : "Go to your workspace"}
        </a>
      </p>
    </div>
  );
}

export default function Invitation({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const { offerId, continueTo, listing } = loaderData;
  const outcome = actionData?.outcome ?? loaderData.outcome;
  const unlisted =
    listing !== null && offerId !== null && !listing.offers.some((offer) => offer.id === offerId);
  return (
    <main id="main" className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-12">
      <PageHeader title="Your invitation" />
      {outcome ? (
        <Outcome outcome={outcome} continueTo={continueTo} joined={actionData?.joined} />
      ) : (
        <section aria-label="Your invitations" className="space-y-4">
          {actionData?.error ? <Notice tone="danger">{actionData.error}</Notice> : null}
          {listing?.unverifiedEmail ? (
            <p className="text-ink-muted">
              Verify {listing.unverifiedEmail} to see invitations sent to that address.
            </p>
          ) : null}
          {unlisted && actionData?.error !== UNLISTED ? (
            <Notice tone="danger" announce={!actionData?.error}>
              {UNLISTED}
            </Notice>
          ) : null}
          {listing?.offers.length === 0 ? (
            <EmptyState
              title="No invitations waiting"
              description="Invitations for your account will appear here."
              action={<a href="/app">Go to your workspace</a>}
            />
          ) : (
            <ul className="divide-y divide-border">
              {listing?.offers.map((offer) => (
                <li
                  key={offer.id}
                  className="flex flex-wrap items-center justify-between gap-4 py-4"
                >
                  <span>
                    <strong className="font-semibold">{offer.organizationName}</strong> ·{" "}
                    {offer.roleName}
                  </span>
                  <Form method="post">
                    <SubmitButton variant="outline" name="offerId" value={offer.id}>
                      Accept invitation
                    </SubmitButton>
                  </Form>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
