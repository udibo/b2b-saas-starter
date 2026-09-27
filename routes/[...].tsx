import { pageTitle } from "@/brand.ts";
import { Link, PageHeader } from "@/components/ui.tsx";
export default function NotFound() {
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-12"
    >
      <title>{pageTitle("Page not found")}</title>
      <PageHeader
        title="Page not found"
        description="This page may have moved or no longer exists."
      />
      <p>
        <Link href="/">Go home</Link>
      </p>
    </main>
  );
}
