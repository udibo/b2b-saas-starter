import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub, useActionData, useLoaderData } from "react-router";
import { describe, expect, it } from "vitest";

import { routeArgs } from "../../test/render.tsx";
import { pageRequest, routeContext, SIGNED_OUT } from "../../test/route-context.ts";
import { LiveRegion } from "../components/ui.tsx";
import type { Route } from "./+types/invitation";
import Invitation, { action, INVITE_OUTCOMES, loader, ownPath } from "./invitation.tsx";

const ORIGIN = "http://localhost:8007";
const OFFER = "0b6a4a52-1c4c-4f2e-9d55-3c8f0c8e2f11";
const LISTING = {
  offers: [{ id: OFFER, organizationName: "Acme", roleName: "Member" }],
  unverifiedEmail: null,
};

async function thrown(promise: Promise<unknown>): Promise<Response> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
  throw new Error("expected the loader to throw a response");
}

describe("ownPath", () => {
  it("drops a return URL that cannot be parsed", () => {
    expect(ownPath("http://", ORIGIN)).toBeNull();
  });

  it("keeps a path on this origin, with its query", () => {
    expect(ownPath("/app/projects?x=1", ORIGIN)).toBe("/app/projects?x=1");
    expect(ownPath(`${ORIGIN}/app`, ORIGIN)).toBe("/app");
  });

  it("drops anything that leaves this origin or loops back to the landing", () => {
    for (const value of [
      "https://evil.example/app",
      "//evil.example/app",
      "/\\evil.example",
      `${ORIGIN}//evil.example/app`,
      `${ORIGIN}/\\evil.example`,
      "http://localhost:9999/app",
      "/invitation?organization-invite=x",
      "javascript:alert(1)",
      null,
      "",
    ]) {
      expect(ownPath(value, ORIGIN)).toBeNull();
    }
  });

  it("drops a same-origin path that normalization or dot segments turn protocol-relative", () => {
    expect(ownPath("/%2F%2Fevil.example", ORIGIN)).toBe("/%2F%2Fevil.example");
    for (const value of [
      "/\t/evil.example",
      "/.//evil.example/x",
      "/%2e//evil.example/x",
      "/.\\/evil.example",
      "/a/..//evil.example/x",
    ]) {
      expect(ownPath(value, ORIGIN), value).toBeNull();
    }
  });
});

describe("invitation loader", () => {
  it("hands the person on when the link names no invitation", async () => {
    const { context } = routeContext(() => ({ status: 200 }));
    expect(
      (await thrown(loader(routeArgs(pageRequest("/invitation"), context)))).headers.get(
        "location",
      ),
    ).toBe("/app");
    expect(
      (
        await thrown(
          loader(routeArgs(pageRequest("/invitation?return_to=%2Fapp%2Fsettings"), context)),
        )
      ).headers.get("location"),
    ).toBe("/app/settings");
  });

  it.each([
    OFFER.slice(1),
    OFFER + "0",
    "x" + OFFER,
    OFFER + "x",
    OFFER.replace("4a52", "4a5z"),
    OFFER.replace("-1c4c-", "-1c4-"),
  ])("rejects an incomplete or malformed offer id %s before querying offers", async (id) => {
    const { context, calls } = routeContext(() => ({ status: 200 }));
    expect(
      await loader(routeArgs(pageRequest("/invitation?organization-invite=" + id), context)),
    ).toEqual({
      offerId: null,
      outcome: "invalid",
      continueTo: null,
      listing: null,
    });
    expect(calls).toEqual([]);
  });

  it("shows an outcome word to anyone, with no session", async () => {
    for (const outcome of INVITE_OUTCOMES) {
      const { context, calls } = routeContext(() => ({ status: 200 }), { session: SIGNED_OUT });
      expect(
        await loader(routeArgs(pageRequest(`/invitation?organization-invite=${outcome}`), context)),
      ).toEqual({ offerId: null, outcome, continueTo: null, listing: null });
      expect(calls).toEqual([]);
    }
  });

  it("treats an id that is no uuid as the invalid outcome, never as something to accept", async () => {
    const { context, calls } = routeContext(() => ({ status: 200 }));
    expect(
      await loader(
        routeArgs(
          pageRequest(
            `/invitation?organization-invite=${encodeURIComponent("../projects/x/archive?")}`,
          ),
          context,
        ),
      ),
    ).toMatchObject({ offerId: null, outcome: "invalid" });
    expect(calls).toEqual([]);
  });

  it("sends a signed-out visitor through this app's own sign-in and back", async () => {
    const { context } = routeContext(() => ({ status: 200 }), { session: SIGNED_OUT });
    const path = `/invitation?organization-invite=${OFFER}`;
    const response = await thrown(loader(routeArgs(pageRequest(path), context)));
    expect(response.headers.get("location")).toBe(
      `/auth/login?return_to=${encodeURIComponent(path)}`,
    );
  });

  it("lists what is waiting for a signed-in person", async () => {
    const { context, calls } = routeContext(() => ({ status: 200, body: LISTING }));
    expect(
      await loader(
        routeArgs(
          pageRequest(`/invitation?organization-invite=${OFFER}&return_to=%2Fapp`),
          context,
        ),
      ),
    ).toEqual({ offerId: OFFER, outcome: null, continueTo: "/app", listing: LISTING });
    expect(calls[0]?.path).toBe("/api/offers");
  });
});

describe("invitation action", () => {
  const accept = (offerId: string) =>
    new Request(`${ORIGIN}/invitation?organization-invite=${offerId}`, {
      method: "POST",
      body: new URLSearchParams({ offerId }),
    });

  it("accepts only an offer the listing came back with", async () => {
    const { context, calls } = routeContext(() => ({ status: 200, body: LISTING }));
    expect(
      await action(routeArgs(accept("8d0e1a1e-0000-4000-8000-000000000000"), context)),
    ).toEqual({
      error: expect.stringContaining("not available for your account"),
    });
    expect(calls.map((call) => call.path)).toEqual(["/api/offers"]);
  });

  it("accepts the listed offer and names the organization joined", async () => {
    const { context, calls } = routeContext((call) =>
      call.method === "POST"
        ? { status: 200, body: { status: "accepted", membership: { organizationId: "org-9" } } }
        : { status: 200, body: LISTING },
    );
    expect(await action(routeArgs(accept(OFFER), context))).toEqual({
      outcome: "accepted",
      joined: { organizationId: "org-9", organizationName: "Acme" },
    });
    expect(calls[1]?.path).toBe(`/api/offers/${OFFER}/accept`);
  });

  it("shows the reported outcome and links to an organization only for a confirmed membership", async () => {
    for (const [body, outcome] of [
      [{ status: "accepted" }, "accepted"],
      [{ status: "expired", membership: { organizationId: "org-9" } }, "expired"],
    ] as const) {
      const { context } = routeContext((call) =>
        call.method === "POST" ? { status: 200, body } : { status: 200, body: LISTING },
      );
      expect(await action(routeArgs(accept(OFFER), context))).toEqual({ outcome });
    }
    const { context } = routeContext((call) =>
      call.method === "POST" ? { status: 200 } : { status: 200, body: LISTING },
    );
    expect(await action(routeArgs(accept(OFFER), context))).toEqual({
      error: "Could not accept this invitation. Please try again.",
    });
  });

  it("hands back the tenant's own outcome word untouched", async () => {
    for (const status of ["expired", "wrong-account", "invalid"]) {
      const { context } = routeContext((call) =>
        call.method === "POST" ? { status: 200, body: { status } } : { status: 200, body: LISTING },
      );
      expect(await action(routeArgs(accept(OFFER), context))).toEqual({ outcome: status });
    }
  });

  it("asks for sign-in when the acceptance session ended and a retry for an unexpected status", async () => {
    const signedOut = routeContext((call) =>
      call.method === "POST" ? { status: 401, body: {} } : { status: 200, body: LISTING },
    );
    const redirect = await thrown(action(routeArgs(accept(OFFER), signedOut.context)));
    expect(redirect.headers.get("location")).toContain("/auth/login?");
    const unavailable = routeContext((call) =>
      call.method === "POST"
        ? { status: 503, body: { status: "accepted" } }
        : { status: 200, body: LISTING },
    );
    expect(await action(routeArgs(accept(OFFER), unavailable.context))).toEqual({
      error: "Could not accept this invitation. Please try again.",
    });
  });

  it("asks to try again when the answer is not an outcome", async () => {
    const { context } = routeContext((call) =>
      call.method === "POST"
        ? { status: 200, body: { status: "weird" } }
        : { status: 200, body: LISTING },
    );
    expect(await action(routeArgs(accept(OFFER), context))).toEqual({
      error: "Could not accept this invitation. Please try again.",
    });
  });
});

describe("Invitation page", () => {
  it("announces the acceptance error after the reloaded listing removes the offer", async () => {
    let offers = LISTING.offers;
    const error = "Could not accept this invitation. Please try again.";
    const Stub = createRoutesStub([
      {
        path: "/invitation",
        HydrateFallback: () => null,
        loader: () => ({
          offerId: OFFER,
          outcome: null,
          continueTo: null,
          listing: { ...LISTING, offers },
        }),
        action: () => {
          offers = [];
          return { error };
        },
        Component: function Page() {
          return (
            <Invitation
              {...({
                loaderData: useLoaderData(),
                actionData: useActionData(),
              } as Route.ComponentProps)}
            />
          );
        },
      },
    ]);
    const { container } = render(
      <LiveRegion>
        <Stub initialEntries={["/invitation"]} />
      </LiveRegion>,
    );
    await userEvent.setup().click(await screen.findByRole("button", { name: "Accept invitation" }));
    expect(await screen.findByText("No invitations waiting")).toBeVisible();
    await waitFor(() =>
      expect(container.querySelector("[aria-live=polite]")?.textContent).toBe(error),
    );
    expect(screen.getByText(/not available for your account/)).toBeVisible();
  });

  function renderInvitation(loaderData: unknown, actionData?: unknown): void {
    const Stub = createRoutesStub([
      {
        path: "/invitation",
        Component: () => (
          <Invitation
            {...({ loaderData, actionData } as unknown as Parameters<typeof Invitation>[0])}
          />
        ),
        HydrateFallback: () => null,
      },
    ]);
    render(<Stub initialEntries={["/invitation"]} />);
  }

  it.each([
    ["accepted", "You're a member now. Continue to your team's workspace.", "border-ok"],
    [
      "invalid",
      "This invitation is no longer available. It may have been used or withdrawn.",
      "border-border",
    ],
    [
      "wrong-account",
      "Sign in with the invited email address and verify it, then open this link again.",
      "border-border",
    ],
  ])("announces the %s outcome and returns to the workspace", (outcome, message, tone) => {
    renderInvitation({ offerId: null, outcome, continueTo: null, listing: null });
    expect(screen.getByText(message)).toHaveClass(tone);
    expect(screen.getByRole("link", { name: "Go to your workspace" })).toHaveAttribute(
      "href",
      "/app",
    );
  });

  it("shows the pending offer and the action error without a missing-offer or verification notice", () => {
    renderInvitation(
      { offerId: OFFER, outcome: null, continueTo: null, listing: LISTING },
      { error: "Please try again." },
    );
    expect(screen.getByText("Acme")).toBeVisible();
    expect(screen.getByText("Acme").parentElement?.textContent).toBe("Acme · Member");
    expect(screen.getByText("Please try again.")).toBeVisible();
    expect(screen.queryByText(/not available for your account/)).toBeNull();
    expect(screen.queryByText(/Verify /)).toBeNull();
    expect(screen.queryByText("No invitations waiting")).toBeNull();
  });

  it("keeps a different pending offer available when the linked one is missing", () => {
    renderInvitation({
      offerId: "8d0e1a1e-0000-4000-8000-000000000000",
      outcome: null,
      continueTo: null,
      listing: LISTING,
    });
    expect(screen.getByText(/not available for your account/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Accept invitation" })).toHaveValue(OFFER);
  });

  it("shows a single refusal when the action and listing both say the offer is unavailable", async () => {
    const { context } = routeContext(() => ({ status: 200, body: { ...LISTING, offers: [] } }));
    const request = new Request(`${ORIGIN}/invitation?organization-invite=${OFFER}`, {
      method: "POST",
      body: new URLSearchParams({ offerId: OFFER }),
    });
    const result = await action(routeArgs(request, context));
    renderInvitation(
      { offerId: OFFER, outcome: null, continueTo: null, listing: { ...LISTING, offers: [] } },
      result,
    );
    expect(screen.getByText(/not available for your account/)).toBeVisible();
  });

  it("offers each waiting invitation", async () => {
    renderInvitation({ offerId: OFFER, outcome: null, continueTo: null, listing: LISTING });
    expect(screen.getByRole("button", { name: "Accept invitation" })).toHaveAttribute(
      "value",
      OFFER,
    );
  });

  it("says when the linked invitation is not among them, and when the address is unverified", async () => {
    renderInvitation({
      offerId: "8d0e1a1e-0000-4000-8000-000000000000",
      outcome: null,
      continueTo: null,
      listing: { offers: [], unverifiedEmail: "ada@example.com" },
    });
    expect(screen.getByText(/not available for your account/)).toBeVisible();
    expect(screen.getByText(/Verify ada@example.com/)).toBeInTheDocument();
    expect(screen.getByText("No invitations waiting")).toBeInTheDocument();
  });

  it("continues into the organization joined through this app's own sign-in", async () => {
    renderInvitation(
      { offerId: OFFER, outcome: null, continueTo: null, listing: LISTING },
      { outcome: "accepted", joined: { organizationId: "org-9", organizationName: "Acme" } },
    );
    const link = screen.getByRole("link", { name: "Continue to Acme" });
    expect(link).toHaveAttribute(
      "href",
      `/auth/login?${new URLSearchParams({ organization: "org-9", return_to: "/app/projects" })}`,
    );
  });

  it("renders an outcome word from the link", async () => {
    renderInvitation({
      offerId: null,
      outcome: "expired",
      continueTo: "/app/settings",
      listing: null,
    });
    expect(screen.getByText(/This invitation expired/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to your workspace" })).toHaveAttribute(
      "href",
      "/app/settings",
    );
  });
});
