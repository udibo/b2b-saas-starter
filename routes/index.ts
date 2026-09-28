import { redirect } from "react-router";
import type { RouteLoaderArgs } from "@udibo/juniper";
import { carriesSession } from "@/auth-navigation.ts";

export function loader({ request }: RouteLoaderArgs): null {
  const url = new URL(request.url);
  if (carriesSession(request)) throw redirect(`/app/projects${url.search}`);
  return null;
}
