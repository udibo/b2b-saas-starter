import { fireEvent, render, screen } from "@testing-library/react";
import { createRoutesStub, data, useRouteError } from "react-router";
import { expect, it } from "vitest";

import { errorResponse } from "../../test/render.tsx";
import { SUPPORT_EMAIL } from "../brand.ts";
import { LoadError, loadErrorCopy } from "./load-error.tsx";

it.each([
  [401, "Sign in again to pick up where you left off."],
  [403, "Your account can't open this page."],
  [404, "This page may have moved or no longer exists, or you can't see it."],
  [500, `This page could not load. Try again, or write to ${SUPPORT_EMAIL} if it keeps happening.`],
])("explains status %s", (status, detail) => {
  expect(loadErrorCopy(errorResponse(status)).detail).toBe(detail);
});

it.each([403, 404, 500])("shows a home link only for missing pages (status %s)", (status) => {
  const Stub = createRoutesStub([
    { path: "*", Component: () => <LoadError error={errorResponse(status)} /> },
  ]);
  render(<Stub initialEntries={["/docs/section"]} />);
  expect(screen.getByRole("heading")).toHaveAttribute("tabindex", "-1");
  expect(screen.queryByRole("link", { name: "Go home" })?.getAttribute("href")).toBe(
    status === 404 ? "/" : undefined,
  );
});

it("handles a retry click inside the router", async () => {
  const Stub = createRoutesStub([
    {
      path: "*",
      loader: () => {
        throw data({}, { status: 429 });
      },
      Component: () => null,
      HydrateFallback: () => null,
      ErrorBoundary: () => <LoadError error={useRouteError()} />,
    },
  ]);
  render(<Stub initialEntries={["/app/projects"]} />);
  expect(fireEvent.click(await screen.findByRole("link", { name: "Try again" }))).toBe(false);
});
