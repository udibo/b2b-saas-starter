import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom parses its default stylesheet on the first getComputedStyle, which the first *ByRole query makes.
getComputedStyle(document.documentElement);

afterEach(() => {
  cleanup();
});
