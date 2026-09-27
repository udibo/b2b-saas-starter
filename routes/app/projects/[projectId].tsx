import { useEffect, useRef, useState } from "react";
import type { RouteProps } from "@udibo/juniper";
import { problemFor } from "@/api-client.ts";
import { useApiClient } from "@/components/api-context.ts";
import { pageTitle } from "@/brand.ts";
import { DevPanel } from "@/components/dev-panel.tsx";
import { LoadError } from "@/components/load-error.tsx";
import {
  Alert,
  Badge,
  Breadcrumb,
  Button,
  Dialog,
  EmptyState,
  Link,
  PageHeader,
  Skeleton,
  useAnnounce,
} from "@/components/ui.tsx";
import { useResource } from "@/components/use-resource.ts";
import type { Project } from "./index.tsx";

export default function ProjectDetail(
  { params }: RouteProps<{ projectId: string }>,
) {
  return (
    <ProjectDetailView key={params.projectId} projectId={params.projectId} />
  );
}

export function ProjectDetailView({ projectId }: { projectId: string }) {
  const { callApi } = useApiClient();
  const project = useResource<{ project: Project; canArchive: boolean }>(
    `/api/projects/${encodeURIComponent(projectId)}`,
    "Could not load this project.",
  );
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);
  const heading = useRef<HTMLDivElement>(null);
  const announce = useAnnounce();
  const detail = project.data;
  useEffect(() => {
    if (!detail) return;
    const title = heading.current?.querySelector("h1");
    if (title) {
      title.tabIndex = -1;
      title.focus();
    }
  }, [detail]);
  async function archive(): Promise<void> {
    if (busy.current || !detail) return;
    busy.current = true;
    setPending(true);
    setNotice(null);
    try {
      const result = await callApi(
        `/api/projects/${encodeURIComponent(projectId)}/archive`,
        { method: "POST" },
      );
      const message = result.status === 200
        ? `Archived ${detail.project.name}.`
        : result.status === 403
        ? problemFor(
          result.body,
          "You cannot archive this project. Ask an owner or administrator.",
        )
        : result.status === 401
        ? "Your session ended. Sign in again to continue."
        : "Could not archive this project. Please try again.";
      setNotice(message);
      announce(message);
      if (result.status === 200) {
        setConfirming(false);
        await project.reload();
      }
    } catch {
      const message = "Could not archive this project. Please try again.";
      setNotice(message);
      announce(message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <>
      <title>{pageTitle(detail?.project.name ?? "Project")}</title>
      <Breadcrumb
        items={[{ label: "Projects", href: "/app/projects" }, {
          label: detail?.project.name ?? "Project",
        }]}
      />
      <div ref={heading}>
        <PageHeader title={detail?.project.name ?? "Project"} />
      </div>
      <section aria-busy={project.loading} className="space-y-6">
        {project.loading ? <Skeleton className="h-32 w-full" /> : null}
        {project.status === 404
          ? (
            <EmptyState
              title="Project not found"
              description="This project is unavailable or you no longer have access."
              action={<Link href="/app/projects">Back to projects</Link>}
            />
          )
          : project.error
          ? (
            <LoadError
              message={project.error}
              status={project.status}
              onRetry={project.reload}
            />
          )
          : null}
        {detail
          ? (
            <>
              <Badge variant={detail.project.archived ? "outline" : "ok"}>
                {detail.project.archived ? "Archived" : "Active"}
              </Badge>
              {notice && !confirming
                ? (
                  <div>
                    <Alert>{notice}</Alert>
                  </div>
                )
                : null}
              {detail.canArchive && !detail.project.archived
                ? (
                  <section className="space-y-4 border-t border-border pt-6">
                    <h2 className="text-lg font-semibold">Danger zone</h2>
                    <p className="text-base text-ink-muted sm:text-sm">
                      Archive a finished project to mark it complete. It stays
                      available to your team.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setNotice(null);
                        setConfirming(true);
                      }}
                    >
                      Archive project
                    </Button>
                  </section>
                )
                : null}
              <DevPanel decidedBy="Live organization permission check" />
            </>
          )
          : null}
      </section>
      <Dialog
        open={confirming}
        onClose={() => {
          if (!busy.current) setConfirming(false);
        }}
        title={`Archive ${detail?.project.name ?? "project"}?`}
        description="This marks the project as complete. Your team can still read it."
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={archive}
          >
            Archive project
          </Button>
        }
      >
        {notice ? <Alert variant="danger">{notice}</Alert> : null}
      </Dialog>
    </>
  );
}
