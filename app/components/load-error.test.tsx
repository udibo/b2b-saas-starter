import { render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { errorResponse } from "../../test/render.tsx";
import { LoadError } from "./load-error.tsx";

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
});
