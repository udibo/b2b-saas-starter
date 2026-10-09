/**
 * The invitation landing's server half. It decides three things before
 * anything is rendered, because all three have to be right without JavaScript:
 *
 * - **What the link names.** An offer id is a uuid and nothing else. A value no
 *   uuid column could hold is the `invalid` outcome — the rule your tenant's
 *   own hosted page applies — and never something the page offers to accept:
 *   the accept call is built from this value, so a crafted one that escapes the
 *   path (`../projects/<id>/archive?`) would aim a different route of this app
 *   at whoever opened the link and spend their session on it. With no
 *   `organization-invite` at all there is nothing to show, so the person is
 *   handed on: this page is where a tenant's home URL points, and every sign-in
 *   that asked for nothing in particular lands on it.
 * - **Who is asking.** An emailed link is opened by a browser with no session
 *   here, so a link naming an offer goes through **this app's own**
 *   `/auth/login` with a `return_to` back to this page — never to your tenant's
 *   hosted invitation page, which is the surface this landing replaces. An
 *   outcome word needs no session: it is your tenant reporting back to whoever
 *   opened the link, and asking them to sign in to read "that invitation
 *   expired" would be a dead end.
 * - **Whether the link's `return_to` may be followed.** Your tenant validated
 *   it against your registered redirect URIs when the invitation was written
 *   and hands it over unchanged as **data**; nothing validates it again for
 *   you, so this app does — a path on its own origin that is not this page
 *   again, or nothing.
 *
 * @module
 */

import { redirect } from "react-router";
import type { AnyParams, RouteLoaderArgs } from "@udibo/juniper";
import { safeReturnTo } from "@udibo/oauth2/url";

import { APP_ORIGIN } from "@/config.ts";
import { bff } from "@/oauth2/server.ts";

import {
  type InvitationLoaderData,
  INVITE_OUTCOMES,
  INVITE_PARAM,
  type InviteOutcome,
} from "./invitation.tsx";

const LANDING_PATH = "/invitation";

const OFFER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function outcomeIn(named: string): InviteOutcome | null {
  return (INVITE_OUTCOMES as readonly string[]).includes(named)
    ? named as InviteOutcome
    : null;
}

function carriesSession(request: Request): boolean {
  return (request.headers.get("cookie") ?? "")
    .split(";")
    .some((entry) => entry.split("=")[0].trim() === bff.cookieName);
}

function ownPath(value: string | null): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value, APP_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== APP_ORIGIN || url.pathname === LANDING_PATH) return null;
  return safeReturnTo(`${url.pathname}${url.search}`, "") || null;
}

export function loader(
  { request }: RouteLoaderArgs<AnyParams, InvitationLoaderData>,
): InvitationLoaderData {
  const url = new URL(request.url);
  const named = url.searchParams.get(INVITE_PARAM) ?? "";
  const continueTo = ownPath(url.searchParams.get("return_to"));
  if (!named) throw redirect(continueTo ?? "/");

  const outcome = outcomeIn(named) ??
    (OFFER_ID.test(named) ? null : "invalid");
  if (!outcome && !carriesSession(request)) {
    const returnTo = encodeURIComponent(`${url.pathname}${url.search}`);
    throw redirect(`/auth/login?return_to=${returnTo}`);
  }
  return { offerId: outcome ? null : named, outcome, continueTo };
}
