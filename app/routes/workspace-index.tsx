import { redirect } from "react-router";

export function loader(): Response {
  return redirect("/app/projects");
}

export default function WorkspaceIndex(): null {
  return null;
}
