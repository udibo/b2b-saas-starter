/**
 * The invitation landing — **this app's page**, not your tenant's. Give your
 * tenant a home URL of `{APP_ORIGIN}/invitation` (Settings → Branding) and the
 * invitation email opens this route as
 * `/invitation?organization-invite=<offerId>`, so an invitee never leaves your
 * product to join an organization.
 *
 * The query parameter carries one of two things, and they are not the same
 * question:
 *
 * - **An offer id** — something to accept. The page lists what is waiting
 *   through `GET /api/offers` and accepts the named one through
 *   `POST /api/offers/{id}/accept`, both relayed with the invitee's own token.
 *   Only an id the listing came back with is ever offered as something to
 *   accept: the link names which of **your own** offers to spend, and holding
 *   somebody else's id is not a reason to send their offer anywhere.
 * - **An outcome word** (`accepted`, `invalid`, `expired`, `wrong-account`) —
 *   your tenant's hosted page reporting back what it did, for somebody who
 *   accepted there and had nowhere else to land. There is nothing to accept;
 *   the page says what happened and stops.
 *
 * Accepting is bound to the person, never to the link: the tenant converts an
 * invitation only for the verified holder of its address and a pending grant
 * only for its own subject, so a landing page cannot widen what a forwarded
 * link is worth. Every refusal comes back as one of the same four words.
 *
 * @module
 */

import { useEffect, useState } from "react";
import type { AnyParams, RouteProps } from "@udibo/juniper";
import { RequireAuth } from "@udibo/oauth2/react";

import { callApi, detailOf, send } from "@/api-client.ts";
import { pageTitle } from "@/brand.ts";
import {
  Alert,
  Button,
  CardHeader,
  Code,
  useAnnounce,
  useNotice,
} from "@/components/ui.tsx";

/** The query parameter the invitation email and the hosted page both use. */
export const INVITE_PARAM = "organization-invite";

/** What the tenant answers instead of an error when accepting is refused. */
export const INVITE_OUTCOMES = [
  "accepted",
  "invalid",
  "expired",
  "wrong-account",
] as const;

/** One of {@linkcode INVITE_OUTCOMES}. */
export type InviteOutcome = typeof INVITE_OUTCOMES[number];

/** What the landing knows before it has asked the tenant anything. */
export interface InvitationLoaderData {
  /** The offer the link named, or `null` when it named an outcome instead. */
  offerId: string | null;
  /** The outcome the hosted page reported back, or `null`. */
  outcome: InviteOutcome | null;
  /** A validated path on this app to continue to, or `null`. */
  continueTo: string | null;
}

interface PendingOffer {
  id: string;
  organizationName: string;
  roleName: string;
}

interface OfferListing {
  offers: PendingOffer[];
  unverifiedEmail: string | null;
}

type AcceptAnswer =
  | { status: "accepted"; membership: { organizationId: string } }
  | { status: "invalid" | "expired" | "wrong-account" };

interface Joined {
  organizationId: string;
  organizationName: string | null;
}

const OUTCOME_SENTENCE: Record<InviteOutcome, string> = {
  "accepted":
    "You are a member now. Your roles there reach this app the next time it mints a credential for you.",
  "invalid":
    "No invitation with that id is open for this account. It may already have been used or withdrawn, or its organization may no longer exist.",
  "expired":
    "That invitation aged out. Ask whoever invited you to send another one.",
  "wrong-account":
    "That invitation was sent to a different email address than this account holds, or to one this account has not verified yet. Sign in as the invited address, or verify it, then open the link again.",
};

const LINK = "font-medium text-accent underline underline-offset-2";

const UNLISTED =
  "The invitation this link names is not waiting for this account. It may already have been used, or it may have been sent to somebody else.";

function isUnlisted(
  listing: OfferListing | null,
  offerId: string | null,
): boolean {
  return listing !== null && offerId !== null &&
    !listing.offers.some((offer) => offer.id === offerId);
}

function actingInUrl(joined: Joined, continueTo: string | null): string {
  const query = new URLSearchParams({ organization: joined.organizationId });
  if (continueTo) query.set("return_to", continueTo);
  return `/auth/login?${query}`;
}

function Outcome(
  { outcome, continueTo, joined }: {
    outcome: InviteOutcome;
    continueTo: string | null;
    joined: Joined | null;
  },
) {
  return (
    <div className="space-y-3">
      <Alert variant={outcome === "accepted" ? "ok" : "default"}>
        {OUTCOME_SENTENCE[outcome]}
      </Alert>
      {outcome === "accepted" && joined
        ? (
          <p className="text-sm text-ink-muted">
            <a className={LINK} href={actingInUrl(joined, continueTo)}>
              Continue acting in {joined.organizationName ?? "it"}
            </a>{" "}
            — that link signs you in again naming the organization, which is how
            its roles reach your credential.
          </p>
        )
        : (
          <p className="text-sm">
            <a className={LINK} href={continueTo ?? "/"}>
              Go to your dashboard
            </a>
          </p>
        )}
    </div>
  );
}

function AcceptOffer({ onAccept }: { onAccept: () => Promise<void> }) {
  const [sending, setSending] = useState(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (sending) return;
        setSending(true);
        onAccept().finally(() => setSending(false));
      }}
    >
      <Button type="submit" size="sm" pending={sending}>
        {sending ? "Accepting…" : "Accept"}
      </Button>
    </form>
  );
}

function Offers(
  { offerId, continueTo }: {
    offerId: string | null;
    continueTo: string | null;
  },
) {
  const [listing, setListing] = useState<OfferListing | null>(null);
  const [problem, setProblem] = useNotice();
  const [outcome, setOutcome] = useState<InviteOutcome | null>(null);
  const [joined, setJoined] = useState<Joined | null>(null);
  const announce = useAnnounce();

  useEffect(() => {
    callApi("/api/offers")
      .then((answer) => {
        if (answer.status === 200) {
          const answered = answer.body as OfferListing;
          setListing(answered);
          if (isUnlisted(answered, offerId)) announce(UNLISTED);
        } else {
          setProblem(
            detailOf(answer.body, "Your invitations could not be read."),
          );
        }
      })
      .catch(() =>
        setProblem("Your invitations could not be read. Try again.")
      );
  }, []);

  async function accept(offer: PendingOffer): Promise<void> {
    setProblem(null);
    let answer;
    try {
      answer = await send(
        `/api/offers/${encodeURIComponent(offer.id)}/accept`,
        {},
      );
    } catch {
      setProblem("That invitation could not be accepted. Try again.");
      return;
    }
    if (answer.status !== 200) {
      setProblem(
        detailOf(answer.body, "That invitation could not be accepted."),
      );
      return;
    }
    const body = answer.body as AcceptAnswer;
    if (body.status === "accepted") {
      setJoined({
        organizationId: body.membership.organizationId,
        organizationName: offer.organizationName,
      });
    }
    setOutcome(body.status);
    announce(OUTCOME_SENTENCE[body.status]);
  }

  if (outcome) {
    return (
      <Outcome outcome={outcome} continueTo={continueTo} joined={joined} />
    );
  }

  const offers = listing?.offers ?? [];
  const unlisted = isUnlisted(listing, offerId);
  return (
    <div className="space-y-3">
      {problem && <Alert variant="danger">{problem}</Alert>}
      {listing?.unverifiedEmail && (
        <p className="text-xs text-ink-muted">
          Invitations sent to{" "}
          <strong className="font-medium text-ink">
            {listing.unverifiedEmail}
          </strong>{" "}
          stay hidden until you verify that address, so this list can be shorter
          than what was sent to you.
        </p>
      )}
      {unlisted && <Alert variant="danger">{UNLISTED}</Alert>}
      {listing && offers.length === 0 && (
        <p className="text-sm text-ink-muted">
          Nothing is waiting for you.{" "}
          <a className={LINK} href="/">Go to your dashboard</a>.
        </p>
      )}
      <ul className="divide-y divide-border border-y border-border">
        {offers.map((offer) => (
          <li
            key={offer.id}
            className="flex flex-wrap items-center gap-2 py-3 text-sm"
          >
            <strong className="font-semibold">{offer.organizationName}</strong>
            {" "}
            as <Code>{offer.roleName}</Code>
            {offer.id === offerId ? " — the one this link names" : ""}
            <span className="ml-auto">
              <AcceptOffer onAccept={() => accept(offer)} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Invitation(
  { loaderData }: RouteProps<AnyParams, InvitationLoaderData>,
) {
  const { offerId, outcome, continueTo } = loaderData;
  return (
    <section className="rounded-lg border border-border bg-surface-raised">
      <title>{pageTitle("Your invitation")}</title>
      <CardHeader title="Your invitation" />
      <div className="space-y-3 px-4 py-4">
        {outcome
          ? <Outcome outcome={outcome} continueTo={continueTo} joined={null} />
          : (
            <>
              {offerId && (
                <p className="text-xs text-ink-muted">
                  This link carries invitation <Code>{offerId}</Code>.
                </p>
              )}
              <RequireAuth
                fallback={
                  <p className="text-sm text-ink-muted">
                    Checking your invitation…
                  </p>
                }
              >
                <Offers offerId={offerId} continueTo={continueTo} />
              </RequireAuth>
            </>
          )}
      </div>
    </section>
  );
}
