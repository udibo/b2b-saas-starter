import { fireEvent, render, screen } from "@testing-library/react";
import { createRoutesStub, data, useRouteError } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { errorResponse } from "../../test/render.tsx";
import { LoadError, loadErrorCopy, rateLimitedMessage } from "./load-error.tsx";

function retryHref(path: string): string | null {
  const Stub = createRoutesStub([
    { path: "*", Component: () => <LoadError error={new Error("boom")} /> },
  ]);
  render(<Stub initialEntries={[path]} />);
  return screen.getByRole("link", { name: "Try again" }).getAttribute("href");
}

describe("LoadError", () => {
  it("retries the page it is on, with its query", () => {
    expect(retryHref("/app/projects?tab=archived")).toBe("/app/projects?tab=archived");
  });

  it("keeps its retry link on this origin when the path starts with two slashes", () => {
    expect(retryHref("//evil.example/sign-in")).toBe("/evil.example/sign-in");
  });

  it("says a session that ended while the page was open ended, and signs in again back to it", () => {
    const Stub = createRoutesStub([
      {
        path: "*",
        Component: () => <LoadError error={errorResponse(401)} />,
      },
    ]);
    render(<Stub initialEntries={["//evil.example/notes?view=all"]} />);
    expect(screen.getByRole("heading", { name: "Your session ended" })).toBeVisible();
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      `/auth/login?return_to=${encodeURIComponent("/evil.example/notes?view=all")}`,
    );
  });

  it.each([
    ["30", "Too many requests right now. Try again in 30 seconds."],
    ["1", "Too many requests right now. Try again in 1 second."],
    [" 45 ", "Too many requests right now. Try again in 45 seconds."],
    ["0", "Too many requests right now. Try again shortly."],
    ["Wed, 21 Oct 2026 07:28:00 GMT", "Too many requests right now. Try again shortly."],
    ["3600", "Too many requests right now. Try again in 3600 seconds."],
    ["3601", "Too many requests right now. Try again shortly."],
    ["99999999999999999999", "Too many requests right now. Try again shortly."],
    ["-5", "Too many requests right now. Try again shortly."],
    ["1.5", "Too many requests right now. Try again shortly."],
    ["", "Too many requests right now. Try again shortly."],
    [null, "Too many requests right now. Try again shortly."],
    [undefined, "Too many requests right now. Try again shortly."],
  ])("tells a person refused with Retry-After %j when to come back", (retryAfter, message) => {
    expect(rateLimitedMessage(retryAfter)).toBe(message);
  });

  it("says a refused page is rate limited rather than broken, with the wait the API gave", () => {
    expect(loadErrorCopy(errorResponse(429, { retryAfter: "12" }))).toEqual({
      title: "Please wait a moment",
      detail: "Too many requests right now. Try again in 12 seconds.",
    });
    expect(loadErrorCopy(errorResponse(429)).detail).toBe(
      "Too many requests right now. Try again shortly.",
    );
    expect(loadErrorCopy(errorResponse(429, { retryAfter: 12 })).detail).toBe(
      "Too many requests right now. Try again shortly.",
    );
  });

  it("says to try again shortly when a 429's payload is not an object", () => {
    expect(loadErrorCopy(errorResponse(429, "slow down")).detail).toBe(
      "Too many requests right now. Try again shortly.",
    );
  });

  it("offers Try again on a 429 but spends no check until the person clicks it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const loader = vi.fn<() => never>(() => {
        throw data({ retryAfter: "2" }, { status: 429 });
      });
      const Stub = createRoutesStub([
        {
          path: "*",
          loader,
          Component: () => null,
          HydrateFallback: () => null,
          ErrorBoundary: () => <LoadError error={useRouteError()} />,
        },
      ]);
      render(<Stub initialEntries={["/app/projects"]} />);
      const retry = await screen.findByRole("link", { name: "Try again" });
      expect(
        screen.getByText("Too many requests right now. Try again in 2 seconds."),
      ).toBeVisible();
      expect(loader).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(loader).toHaveBeenCalledTimes(1);
      fireEvent.click(retry);
      await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
    } finally {
      vi.useRealTimers();
    }
  });
});
