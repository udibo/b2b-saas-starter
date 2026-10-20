import { index, route } from "@react-router/dev/routes";
import type { RouteConfig } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("invitation", "routes/invitation.tsx"),
  route("app", "routes/workspace.tsx", [
    index("routes/workspace-index.tsx"),
    route("projects", "routes/projects.tsx"),
    route("projects/new", "routes/project-new.tsx"),
    route("projects/:projectId", "routes/project.tsx"),
    route("activity", "routes/activity.tsx"),
    route("organizations/new", "routes/organization-new.tsx"),
    route("settings", "routes/settings.tsx"),
    route("settings/members/:userId", "routes/member-access.tsx"),
  ]),
  route("*", "routes/not-found.tsx"),
] satisfies RouteConfig;
