import { useLocation } from "react-router";

/** Returns to the current page, including its invitation or project query, after sign-in. */
export function SignInLink({ className }: { className?: string }) {
  const { pathname, search, hash } = useLocation();
  return (
    <a
      className={className}
      href={`/auth/login?return_to=${
        encodeURIComponent(pathname + search + hash)
      }`}
    >
      Sign in
    </a>
  );
}
