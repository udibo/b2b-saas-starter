import { createContext, useContext } from "react";
import type { Resource } from "@/components/use-resource.ts";

export interface Organization {
  id: string;
  slug: string;
  name: string;
  roles: string[];
}
export interface Workspace {
  organizations: Resource<{ organizations: Organization[] }>;
  active: Organization | null;
}
export const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace(): Workspace {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("Workspace is unavailable.");
  return value;
}
