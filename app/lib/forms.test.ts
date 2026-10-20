import { describe, expect, it } from "vitest";

import { formText } from "./forms.ts";

describe("formText", () => {
  it("reads a field's trimmed text, and nothing for a missing field or a file", () => {
    const form = new FormData();
    form.set("name", "  Launch ");
    form.set("upload", new File(["x"], "x.txt"));
    expect(formText(form, "name")).toBe("Launch");
    expect(formText(form, "missing")).toBe("");
    expect(formText(form, "upload")).toBe("");
  });
});
