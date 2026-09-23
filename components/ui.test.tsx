import { assert, assertEquals, assertFalse } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import type { MouseEvent, ReactElement } from "react";

import { Button } from "./ui.tsx";

interface RenderedButton {
  "aria-disabled"?: boolean;
  disabled?: boolean;
  className: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
}

function rendered(element: ReactElement): RenderedButton {
  return element.props as RenderedButton;
}

function click(button: RenderedButton): { prevented: boolean } {
  const outcome = { prevented: false };
  button.onClick?.({
    preventDefault: () => {
      outcome.prevented = true;
    },
  } as MouseEvent<HTMLButtonElement>);
  return outcome;
}

describe("Button pending", () => {
  it("stays focusable and says so with aria-disabled, never the native attribute", () => {
    const button = rendered(Button({ type: "submit", pending: true }));

    assertEquals(button["aria-disabled"], true);
    assertFalse(
      button.disabled,
      "a natively disabled button that holds focus drops it to the page body",
    );
  });

  it("cancels a click, which is what stops a second form submit, and skips the caller's onClick", () => {
    let calls = 0;
    const button = rendered(
      Button({ type: "submit", pending: true, onClick: () => calls++ }),
    );

    assert(click(button).prevented, "the submit must be cancelled");
    assertEquals(calls, 0);
  });

  it("submits and runs onClick as usual once it is idle", () => {
    let calls = 0;
    const button = rendered(Button({ type: "submit", onClick: () => calls++ }));

    assertFalse(click(button).prevented);
    assertEquals(calls, 1);
    assertFalse(button["aria-disabled"]);
  });

  it("dims while pending except under a keyboard focus ring (WCAG 1.4.11)", () => {
    const { className } = rendered(Button({ pending: true }));

    assert(
      className.split(" ").includes(
        "aria-disabled:not-focus-visible:opacity-50",
      ),
    );
  });
});
