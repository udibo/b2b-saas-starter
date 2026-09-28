import { Alert } from "@/components/ui.tsx";

export function SignInOutcome({ search }: { search: string }) {
  const params = new URLSearchParams(search);
  const message = params.get("organization-switch") === "unavailable"
    ? "That sign-in did not complete: the organization is not available to you. Choose another organization or ask an owner to invite you."
    : params.get("sign-in") === "failed"
    ? "That sign-in did not complete. Try again."
    : null;
  return message ? <Alert variant="danger">{message}</Alert> : null;
}
