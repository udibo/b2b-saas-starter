import { useOAuth2 } from "@udibo/oauth2/react";
import { useAppSettings } from "@/components/app-context.tsx";
import { Badge, Code, Link } from "@/components/ui.tsx";

export function DevPanel({ decidedBy }: { decidedBy?: string }) {
  const { showDevPanel } = useAppSettings();
  return showDevPanel ? <AuthorizationDetails decidedBy={decidedBy} /> : null;
}

function AuthorizationDetails({ decidedBy }: { decidedBy?: string }) {
  const { user } = useOAuth2();
  const permissions = Array.isArray(user?.permissions)
    ? user.permissions.filter((value): value is string =>
      typeof value === "string"
    )
    : [];
  return (
    <details className="rounded-md border border-border p-4 text-base sm:text-sm">
      <summary className="cursor-pointer font-medium">
        How this page was authorized
      </summary>
      <div className="flex flex-col gap-3 pt-4">
        <p>
          Active organization:{" "}
          <Code>{String(user?.organizationId ?? "None")}</Code>
        </p>
        <div className="flex flex-wrap gap-2">
          {permissions.map((permission) => (
            <Badge key={permission} variant="outline">{permission}</Badge>
          ))}
        </div>
        {decidedBy
          ? (
            <p>
              Decision: <Code>{decidedBy}</Code>
            </p>
          )
          : null}
        <p>
          Read the{" "}
          <Link href="https://github.com/udibo/b2b-saas-starter/blob/main/docs/why.md">
            authorization guide
          </Link>{" "}
          for the model behind these decisions.
        </p>
      </div>
    </details>
  );
}
