/**
 * The one rule for a name a person types and others read back, a project's or
 * an organization's. The forms and the API both apply it.
 *
 * @module
 */

/** The longest name accepted, in UTF-16 code units: what an input's `maxLength` counts. */
export const NAME_LIMIT = 100;

/** Why a name was refused. */
export type NameProblem = "missing" | "hidden_characters" | "too_long";

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const VISIBLE = /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{P}\p{S}]/u;

/** Why the trimmed `name` cannot be stored, or `null` when it can. */
export function nameProblem(name: string): NameProblem | null {
  if (name.length > NAME_LIMIT) return "too_long";
  if (HIDDEN.test(name)) return "hidden_characters";
  if (!VISIBLE.test(name)) return "missing";
  return null;
}

/** What a form says about a refused name. */
export function nameProblemCopy(problem: NameProblem, of: "project" | "organization"): string {
  const copy: Record<NameProblem, string> = {
    missing: of === "project" ? "Enter a project name." : "Enter an organization name.",
    hidden_characters: "Remove line breaks and hidden characters from the name.",
    too_long: `Use a name of ${NAME_LIMIT} characters or fewer.`,
  };
  return copy[problem];
}

/** The {@linkcode NameProblem} a 400 from this app's API names, if any. */
export function refusedNameProblem(body: unknown): NameProblem | null {
  if (typeof body !== "object" || body === null) return null;
  const code: unknown = Reflect.get(body, "code");
  const reason: unknown = Reflect.get(body, "reason");
  const named = code === "invalid_project_name" || code === "invalid_organization_name";
  return named && (reason === "missing" || reason === "hidden_characters" || reason === "too_long")
    ? reason
    : null;
}
