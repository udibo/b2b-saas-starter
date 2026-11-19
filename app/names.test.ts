import { describe, expect, it } from "vitest";

import { NAME_LIMIT, nameProblem, nameProblemCopy, refusedNameProblem } from "./names.ts";

describe("nameProblem", () => {
  it("accepts a visible name up to the limit, in any script", () => {
    expect(nameProblem("Roadmap")).toBeNull();
    expect(nameProblem("東京")).toBeNull();
    expect(nameProblem("x".repeat(NAME_LIMIT))).toBeNull();
  });

  it("refuses a name past the limit in UTF-16 code units", () => {
    expect(nameProblem("x".repeat(NAME_LIMIT + 1))).toBe("too_long");
    expect(nameProblem("📝".repeat(NAME_LIMIT / 2 + 1))).toBe("too_long");
  });

  it("refuses line breaks and control, formatting and bidirectional characters", () => {
    for (const name of ["Road\nmap", "Road\tmap", "Road​map", "Road‮map", "Road map"]) {
      expect(nameProblem(name)).toBe("hidden_characters");
    }
  });

  it("refuses a name with nothing visible in it", () => {
    for (const name of ["", " ", "　", "́"]) expect(nameProblem(name)).toBe("missing");
  });

  it("refuses a name of blank Braille cells or private-use characters, as Udibo's API does", () => {
    for (const codePoints of [[0x2800, 0x2800], [0xe000], [0x3164]]) {
      expect(nameProblem(String.fromCodePoint(...codePoints))).toBe("missing");
    }
    expect(nameProblem(String.fromCodePoint(0x2801, 0x2800, 0x2803))).toBeNull();
  });
});

describe("nameProblemCopy", () => {
  it("words each problem for the thing being named", () => {
    expect(nameProblemCopy("missing", "project")).toBe("Enter a project name.");
    expect(nameProblemCopy("missing", "organization")).toBe("Enter an organization name.");
    expect(nameProblemCopy("hidden_characters", "project")).toContain("hidden characters");
    expect(nameProblemCopy("too_long", "organization")).toContain(String(NAME_LIMIT));
  });
});

describe("refusedNameProblem", () => {
  it("reads the problem from a name refusal and nothing else", () => {
    expect(refusedNameProblem({ code: "invalid_project_name", reason: "too_long" })).toBe(
      "too_long",
    );
    expect(refusedNameProblem({ code: "invalid_organization_name", reason: "missing" })).toBe(
      "missing",
    );
    expect(refusedNameProblem({ code: "invalid_request", reason: "missing" })).toBeNull();
    expect(refusedNameProblem({ code: "invalid_project_name", reason: "other" })).toBeNull();
    expect(refusedNameProblem({ code: "organization_required" })).toBeNull();
    expect(refusedNameProblem(null)).toBeNull();
    expect(refusedNameProblem("text")).toBeNull();
  });
});
