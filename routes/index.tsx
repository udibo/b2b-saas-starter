import { useLocation } from "react-router";
import { APP_NAME, pageTitle, TAGLINE } from "@/brand.ts";
import { SignInOutcome } from "@/components/sign-in-outcome.tsx";
import { PageHeader } from "@/components/ui.tsx";

export default function Home() {
  const { search } = useLocation();
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-16 sm:py-24"
    >
      <title>{pageTitle("Welcome")}</title>
      <SignInOutcome search={search} />
      <PageHeader
        title={TAGLINE}
        description={`Keep your team's projects and updates together in ${APP_NAME}.`}
      />
      <div className="text-base sm:text-sm">
        <a
          href="/auth/login"
          className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 py-2 font-medium text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Sign in
        </a>
      </div>
      <div className="grid gap-8 border-t border-border pt-8 sm:grid-cols-3">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Projects in one place</h2>
          <p className="text-base text-ink-muted sm:text-sm">
            Find your team's work and keep completed projects on record.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">A space for every team</h2>
          <p className="text-base text-ink-muted sm:text-sm">
            Switch between organizations and invite the people you work with.
          </p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Stay up to date</h2>
          <p className="text-base text-ink-muted sm:text-sm">
            See membership updates without losing track of your projects.
          </p>
        </section>
      </div>
    </main>
  );
}
