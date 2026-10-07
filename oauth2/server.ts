/**
 * Wires this app to a Udibo Identity tenant. Server-only — never imported by the React
 * client bundle, which uses `oauth2/browser-client.ts` instead.
 *
 * Two pieces:
 *
 * 1. **An OAuth2 client + Hono BFF** — a confidential client that resolves the
 *    tenant's endpoints through RFC 8414 discovery
 *    (`{UDIBO_ISSUER}/.well-known/oauth-authorization-server`) and owns the
 *    browser session cookie. Tokens stay server-side.
 * 2. **A resource server** — validates the session's access token by RFC 7662
 *    introspection, projecting the response into {@link TenantUser}: the
 *    `permissions` claim, and the active organization's `org_id` / `org_slug`.
 *
 * @module
 */

import { DirectClient, MemoryDiscoveryCache } from "@udibo/oauth2/client";
import { HonoBff } from "@udibo/oauth2/hono/bff";
import { HonoResourceServer } from "@udibo/oauth2/hono/resource-server";
import { IntrospectionTokenReader } from "@udibo/oauth2/server/resource";

import { REALM } from "@/brand.ts";
import {
  APP_ORIGIN,
  SESSION_SECRETS,
  UDIBO_CLIENT_ID,
  UDIBO_CLIENT_SECRET,
  UDIBO_ISSUER,
} from "@/config.ts";
import { DatabaseSessionStore } from "@/data/session-store.ts";
import { db } from "@/db/mod.ts";

/** The signed-in user as this app sees them, projected from introspection. */
export interface TenantUser {
  id: string;
  username?: string;
  /** The `permissions` claim: what the tenant's roles resolve to for them. */
  permissions: string[];
  /** The active organization's id, absent when none is active. */
  organizationId?: string;
  /** The active organization's stable handle, absent when none is active. */
  organizationSlug?: string;
}

/** The OAuth2 client identity on a token, projected from introspection. */
export interface TenantClient {
  id: string;
}

function stringsOf(claim: unknown): string[] {
  return Array.isArray(claim)
    ? claim.filter((entry) => typeof entry === "string")
    : [];
}

function stringOf(claim: unknown): string | undefined {
  return typeof claim === "string" ? claim : undefined;
}

/**
 * Validates access tokens against the tenant's introspection endpoint. One
 * round-trip per request — cache the result, or validate the tenant's JWTs
 * locally against its JWKS, if that cost matters in your deployment.
 */
export const tokenReader: IntrospectionTokenReader<TenantClient, TenantUser> =
  new IntrospectionTokenReader<TenantClient, TenantUser>({
    introspectionEndpoint: `${UDIBO_ISSUER}/api/oauth2/introspect`,
    clientId: UDIBO_CLIENT_ID,
    clientSecret: UDIBO_CLIENT_SECRET,
    getClient: (data) => ({ id: data.client_id ?? "" }),
    getUser: (data) =>
      data.sub
        ? {
          id: data.sub,
          username: stringOf(data.username),
          permissions: stringsOf(data.permissions),
          organizationId: stringOf(data.org_id),
          organizationSlug: stringOf(data.org_slug),
        }
        : undefined,
  });

const oauthClient = new DirectClient({
  clientId: UDIBO_CLIENT_ID,
  clientSecret: UDIBO_CLIENT_SECRET,
  redirectUri: `${APP_ORIGIN}/auth/callback`,
  issuer: UDIBO_ISSUER,
  discoveryCache: new MemoryDiscoveryCache(),
});

export const resourceServer = new HonoResourceServer<TenantClient, TenantUser>({
  resolve: () => ({ services: { tokenService: tokenReader } }),
  realm: REALM,
});

/**
 * The confidential client and the browser session it owns. Tokens stay
 * server-side — in the `sessions` table, sealed by `data/session-store.ts`
 * under `SESSION_SECRET`, so a session survives a restart and every instance
 * on the database honours the same cookie; `/auth/*` is the only thing the
 * React app talks to.
 *
 * `organization` is the one authorize parameter a login link may choose, which
 * is how the dashboard's switcher re-mints a credential for another
 * organization without sending anybody to a hosted page:
 * `/auth/login?organization=acme`. Browser-chosen and safe to be — the tenant
 * resolves the value against the person's **own** accepted memberships and
 * refuses every unavailable organization identically, so the worst a crafted
 * value buys is a sign-in they could already have had, and the parameter scopes
 * **the credential this request issues** and nothing else, so a link anybody
 * can send never repoints the organization that person is acting in for the
 * other applications on the tenant (the
 * pick that outlives one credential is written only by the hosted switcher's
 * same-origin POST). A parameter your deployment should decide instead belongs
 * in `extraParams`, which no browser can reach.
 *
 * `onCallbackError` is what makes that switch survivable. A listing is a moment
 * stale by construction, so a link naming an organization the person can no
 * longer act in is ordinary, and the authorization server refuses it by
 * redirecting the browser back here with an `error` — where the default is a
 * `400` JSON body on this app's own origin, which is a dead end. The two codes
 * this starter can produce land on the dashboard with a parameter it renders.
 * `invalid_request` is the switch refusal and also an expired sign-in link, so
 * the notice leads with the sign-in not completing; an application with more
 * entry points should branch further on `error.error_description`, which
 * carries the authorization server's own reason.
 */
export const bff: HonoBff = new HonoBff({
  client: oauthClient,
  resourceServer,
  sessionStore: new DatabaseSessionStore({ db, secrets: SESSION_SECRETS }),
  defaultReturnTo: "/",
  forwardedParams: ["organization"],
  onCallbackError: (c, error) =>
    c.redirect(
      error.error === "invalid_request"
        ? "/?organization-switch=unavailable"
        : "/?sign-in=failed",
    ),
  scope: "openid profile email",
  resolveUser: async (tokens) => {
    const token = await tokenReader.getToken(tokens.accessToken);
    if (!token?.user) return null;
    return {
      sub: token.user.id,
      username: token.user.username,
      permissions: token.user.permissions,
      organizationId: token.user.organizationId,
      organizationSlug: token.user.organizationSlug,
    };
  },
  // SameSite=Strict (the toolkit's default) is withheld on the cross-site
  // redirect chain back from the tenant, which /invitation reads before it
  // renders — its loader would redirect to sign-in forever.
  cookie: { secure: APP_ORIGIN.startsWith("https:"), sameSite: "Lax" },
});
