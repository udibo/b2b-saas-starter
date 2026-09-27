import { SignInLink } from "@/components/sign-in-link.tsx";
import { useEffect, useRef, useState } from "react";
import type { AnyParams, RouteProps } from "@udibo/juniper";
import { useOAuth2 } from "@udibo/oauth2/react";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import { LoadError } from "@/components/load-error.tsx";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Link,
  PageHeader,
  Skeleton,
  useAnnounce,
} from "@/components/ui.tsx";
import { useResource } from "@/components/use-resource.ts";

export const INVITE_PARAM = "organization-invite";
export const INVITE_OUTCOMES = [
  "accepted",
  "invalid",
  "expired",
  "wrong-account",
] as const;
export type InviteOutcome = typeof INVITE_OUTCOMES[number];
export interface InvitationLoaderData {
  offerId: string | null;
  outcome: InviteOutcome | null;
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
interface Joined {
  organizationId: string;
  organizationName: string;
}
const OUTCOME_SENTENCE: Record<InviteOutcome, string> = {
  accepted: "You're a member now. Continue to your team's workspace.",
  invalid:
    "This invitation is no longer available. It may have been used or withdrawn.",
  expired:
    "This invitation expired. Ask the person who invited you to send another.",
  "wrong-account":
    "Sign in with the invited email address and verify it, then open this link again.",
};
const UNLISTED =
  "This invitation is not available for your account. It may have been used or sent to someone else.";

function Outcome(
  { outcome, continueTo, joined }: {
    outcome: InviteOutcome;
    continueTo: string | null;
    joined: Joined | null;
  },
) {
  const params = joined
    ? new URLSearchParams({
      organization: joined.organizationId,
      return_to: continueTo ?? "/app/projects",
    })
    : null;
  return (
    <div className="space-y-4">
      <Alert variant={outcome === "accepted" ? "ok" : "default"}>
        {OUTCOME_SENTENCE[outcome]}
      </Alert>
      <p>
        {params
          ? (
            <a
              className="font-medium text-accent underline underline-offset-2"
              href={`/auth/login?${params}`}
            >
              Continue to {joined!.organizationName}
            </a>
          )
          : <Link href={continueTo ?? "/"}>Go to your dashboard</Link>}
      </p>
    </div>
  );
}

export function InvitationOffers(
  { offerId, continueTo }: {
    offerId: string | null;
    continueTo: string | null;
  },
) {
  const { send } = useApiClient();
  const listing = useResource<OfferListing>(
    "/api/offers",
    "Could not load your invitations.",
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<InviteOutcome | null>(null);
  const [joined, setJoined] = useState<Joined | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const completed = useRef<HTMLDivElement>(null);
  const announce = useAnnounce();
  const unlisted = listing.data !== null && offerId !== null &&
    !listing.data.offers.some((offer) => offer.id === offerId);
  useEffect(() => {
    if (unlisted) announce(UNLISTED);
  }, [unlisted]);
  useEffect(() => {
    if (outcome) completed.current?.focus();
  }, [outcome]);
  async function accept(offer: PendingOffer): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    try {
      const answer = await send(
        `/api/offers/${encodeURIComponent(offer.id)}/accept`,
        {},
      );
      const body = answer.body as {
        status?: InviteOutcome;
        membership?: { organizationId: string };
      } | null;
      if (
        answer.status !== 200 || !body?.status ||
        !INVITE_OUTCOMES.includes(body.status) ||
        (body.status === "accepted" && !body.membership?.organizationId)
      ) {
        const message = "Could not accept this invitation. Please try again.";
        setProblem(message);
        announce(message);
        return;
      }
      if (body.status === "accepted") {
        setJoined({
          organizationId: body.membership!.organizationId,
          organizationName: offer.organizationName,
        });
      }
      setOutcome(body.status);
      announce(OUTCOME_SENTENCE[body.status]);
    } catch {
      const message = "Could not accept this invitation. Please try again.";
      setProblem(message);
      announce(message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  if (outcome) {
    return (
      <div ref={completed} tabIndex={-1}>
        <Outcome outcome={outcome} continueTo={continueTo} joined={joined} />
      </div>
    );
  }
  return (
    <section
      aria-busy={listing.loading}
      aria-label="Your invitations"
      className="space-y-4"
    >
      {listing.loading ? <Skeleton className="h-24 w-full" /> : null}
      {listing.error
        ? (
          <LoadError
            message={listing.error}
            status={listing.status}
            onRetry={listing.reload}
          />
        )
        : null}
      {problem ? <Alert variant="danger">{problem}</Alert> : null}
      {listing.data?.unverifiedEmail
        ? (
          <p className="text-ink-muted">
            Verify {listing.data.unverifiedEmail}{" "}
            to see invitations sent to that address.
          </p>
        )
        : null}
      {unlisted ? <Alert variant="danger">{UNLISTED}</Alert> : null}
      {listing.data?.offers.length === 0
        ? (
          <EmptyState
            title="No invitations waiting"
            description="Invitations for your account will appear here."
            action={<Link href="/">Go to your dashboard</Link>}
          />
        )
        : null}
      {listing.data?.offers.length
        ? (
          <ul role="list" className="divide-y divide-border">
            {listing.data.offers.map((offer) => (
              <li
                key={offer.id}
                className="flex flex-wrap items-center justify-between gap-4 py-4"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <strong className="font-semibold">
                    {offer.organizationName}
                  </strong>
                  <Badge variant="outline">{offer.roleName}</Badge>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  pending={pending}
                  onClick={() => accept(offer)}
                >
                  Accept invitation
                </Button>
              </li>
            ))}
          </ul>
        )
        : null}
    </section>
  );
}

export default function Invitation(
  { loaderData }: RouteProps<AnyParams, InvitationLoaderData>,
) {
  const { offerId, outcome, continueTo } = loaderData;
  const { isAuthenticated, isLoading } = useOAuth2();
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-12"
    >
      <title>{pageTitle("Your invitation")}</title>
      <PageHeader title="Your invitation" />
      {outcome
        ? <Outcome outcome={outcome} continueTo={continueTo} joined={null} />
        : isLoading
        ? (
          <div aria-busy="true" aria-label="Loading your invitation">
            <Skeleton className="h-24 w-full" />
          </div>
        )
        : isAuthenticated
        ? (
          <InvitationOffers
            key={offerId}
            offerId={offerId}
            continueTo={continueTo}
          />
        )
        : (
          <Alert>
            <p>
              Your session ended.{" "}
              <SignInLink className="font-medium underline underline-offset-2" />
              {" "}
              to see your invitation.
            </p>
          </Alert>
        )}
    </main>
  );
}
