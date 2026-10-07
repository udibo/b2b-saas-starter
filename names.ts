/**
 * The one rule for a name a person types and others read back — a project's
 * or an organization's. Browser-safe, so a form refuses what the API would.
 *
 * @module
 */

/**
 * The longest name accepted, in UTF-16 code units: the unit an input's
 * `maxLength` counts, and the one the tenant's own organization-name limit
 * counts.
 */
export const NAME_LIMIT = 100;

/** Why a name was refused. */
export type NameProblem = "missing" | "hidden_characters" | "too_long";

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{M}]/u;

/**
 * Why `name` cannot be stored, or `null` when it can. Pass it trimmed. A name
 * is refused when it is over {@linkcode NAME_LIMIT}, when it carries a line
 * break, control, formatting or bidirectional character, or when nothing in it
 * is visible.
 */
export function nameProblem(name: string): NameProblem | null {
  if (name.length > NAME_LIMIT) return "too_long";
  if (HIDDEN.test(name)) return "hidden_characters";
  if (!VISIBLE.test(name)) return "missing";
  return null;
}

/** End-user copy for a refused name of a project or an organization. */
export function nameProblemCopy(
  problem: NameProblem,
  of: "project" | "organization",
): string {
  switch (problem) {
    case "missing":
      return of === "project"
        ? "Enter a project name."
        : "Enter an organization name.";
    case "hidden_characters":
      return "Remove line breaks and hidden characters from the name.";
    case "too_long":
      return `Use a name of ${NAME_LIMIT} characters or fewer.`;
  }
}

/** The {@linkcode NameProblem} a `400` from this app's API names, if any. */
export function refusedNameProblem(body: unknown): NameProblem | null {
  const { code, reason } = (body ?? {}) as { code?: unknown; reason?: unknown };
  const named = code === "invalid_project_name" ||
    code === "invalid_organization_name";
  return named &&
      (reason === "missing" || reason === "hidden_characters" ||
        reason === "too_long")
    ? reason
    : null;
}
