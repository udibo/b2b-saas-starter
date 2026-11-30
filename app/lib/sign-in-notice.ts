/** What a page says when a sign-in came back without completing, by the reason the callback named. */
export const SIGN_IN_NOTICES = {
  failed: "Sign-in did not complete. Please try again.",
  unavailable:
    "Sign-in did not complete. If you chose an organization, it may no longer be available to your account; pick another.",
} as const;

/** The notice for `?sign-in=failed` or `?organization-switch=unavailable`, or `null`. */
export function signInNotice(params: URLSearchParams): string | null {
  if (params.get("organization-switch") === "unavailable") return SIGN_IN_NOTICES.unavailable;
  if (params.get("sign-in") === "interactive")
    return "Sign in again to finish opening your organization.";
  if (params.get("sign-in") === "failed") return SIGN_IN_NOTICES.failed;
  return null;
}
