import { bff } from "@/oauth2/server.ts";

/** Checks cookie presence for navigation only; API routes independently authorize every request. */
export function carriesSession(request: Request): boolean {
  return (request.headers.get("cookie") ?? "").split(";")
    .some((entry) => entry.split("=")[0].trim() === bff.cookieName);
}
