# Why b2b-saas is built this way

The reasoning behind this starter, kept out of the [README](../README.md) so
that one stays a quickstart. It is yours to keep, rewrite or delete.

## Two ways to authorize, and when each is right

This is the one design decision the starter is built around, and getting it
wrong is the common mistake.

**`GET /api/projects` decides from the claim already on the request.** The
resource server put it there when it introspected the token, so the decision
costs no extra call — and because your tenant re-resolves the permission set on
every introspection, it is not a stale answer: a role granted a moment ago
already counts, and a revoked one has already stopped. Use this for capabilities
that answer "may this person use this feature at all".

The one staleness this starter does contain is **its own copy**. The BFF
resolves your user once in the sign-in callback and stores that projection in
the session, so that projection is as old as the sign-in — re-read it rather
than trusting it. The API routes above never touch that copy: they read the
introspection response for the request in hand. Render from it — show a name, or
mark the active organization, on a page the server renders — and never authorize
from it.

**But a claim is only an answer about a scope**, and this is the trap the route
has to handle. When the credential carries `org_id`, the permission set was
resolved for **that organization plus tenant-wide roles** — it says nothing
about the caller's other organizations. So the route reads `org_id` too and
narrows the listing to it; spending an Acme-scoped `projects:read` on
Northwind's rows would be a leak, and one this starter's suite pins. Without
`org_id` the set is tenant-wide only, which does hold everywhere, so the listing
spans every membership.

**`POST /api/projects` decides from the claim too.** A new project belongs to
the organization the credential acts in — its `org_id` — and never to one the
request body names, so the permission set resolved for that organization is the
answer about exactly the right scope: `projects:write` there, or a refusal. A
credential acting in no organization has nowhere to create, and is refused
before the permission is read. The project list reports the same rule as
`canCreate`, so the page offers **New project** only where the create would
succeed.

**`POST /api/projects/:projectId/archive` asks `POST /api/check`.** Archiving
names an **organization**, and a credential carries at most one organization's
permissions. Somebody who belongs to two and has picked neither signs in
carrying neither, so no claim can distinguish "archive in Acme" from "archive in
Northwind"; somebody who has picked one carries an answer about that one only.
Either way the claim is the wrong instrument. The route resolves the project's
organization from its own rows and lets your tenant answer live, per request.
The organization it names is what makes this the right instrument — not
freshness, which the introspected claim already has. Use this whenever the
question names a specific organization or resource.

**`GET /api/projects/:projectId` checks the named organization too.** It
requires the read permission, hides unknown and non-member projects behind the
same 404, then checks both read and archive access for that project's own
organization. A read grant scoped to Acme cannot reveal another organization's
project. `canArchive` comes from the live archive check, so the detail page does
not offer an action merely because the current credential can archive elsewhere.
The archive endpoint checks again when the person confirms.

The claim's shape follows your people's memberships and their current pick, and
it is worth knowing before you read a `permissions` array and wonder where a
role went:

| Situation                | What a fresh credential carries                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Exactly one membership   | That organization auto-selects: `org_id`, `org_slug`, `org_roles`, and its roles folded into `permissions` |
| Two or more, one picked  | The picked organization's claims, and **its** roles folded into `permissions` — not the others'            |
| Two or more, none picked | No organization claims, and `permissions` holds tenant-wide roles only                                     |
| No memberships           | Tenant-wide roles only                                                                                     |

**Picking one is this app's own link.** `oauth2/server.ts` lists `organization`
in the BFF's `forwardedParams`, so the organization switcher uses
`/auth/login?organization=<slug>` — a same-origin link that re-mints the
credential through the authorization request and lands the person back here.
Nobody is sent to your tenant's `/organizations` page to pick. The parameter is
browser-chosen and safe to be, on two counts. The tenant resolves it against
that person's **own** accepted memberships and refuses every unavailable
organization identically, so the worst a crafted value buys is a sign-in they
could already have had. And it **scopes the credential this app is issued and
nothing else** — the id token, access token, UserInfo and introspection of that
one sign-in — so a link anybody can send never repoints which organization the
person is acting in for the other applications on your tenant. The pick that
outlives one credential is written only by the hosted switcher on Udibo's own
site, from a same-origin `POST`. Which organization a credential gets, in order:
the one your request names, else the one the person picked on that switcher,
else their sole membership. A value your deployment should decide instead goes
in `extraParams`, which no browser can reach. To move a credential without a
round trip through the authorization server at all, name `organization_id` on a
**refresh** request instead — same rule, one exchange.

**A switch can be refused, and that path needs a landing too.** A listing is a
moment stale by construction, so a link naming an organization the person can no
longer act in is ordinary rather than exotic. Your tenant refuses it — and every
unavailable organization identically — by sending the browser back to
`/auth/callback` with an `error`, where the BFF's default is a `400` JSON body
**on your own origin**: a dead end with nothing to click. `onCallbackError` in
`oauth2/server.ts` turns that into `/?organization-switch=unavailable`, which
the root redirect preserves on `/app/projects`. The workspace renders a sentence
saying what to do next.

Picking one is not a substitute for asking. The claim still answers for one
organization at a time, so `POST /api/check` stays the instrument whenever the
question names an organization the credential may not be acting in.

## Organizations, from your own screens

Your people create organizations, invite each other, accept those invitations
and read a roster **here**, in this app's own screens. The surface behind them
is your tenant's own host:

```
POST   {UDIBO_ISSUER}/api/organizations
PATCH  {UDIBO_ISSUER}/api/organizations/{id}
DELETE {UDIBO_ISSUER}/api/organizations/{id}
GET    {UDIBO_ISSUER}/api/organizations/{id}/members
DELETE {UDIBO_ISSUER}/api/organizations/{id}/members/{userId}/{role}
GET    {UDIBO_ISSUER}/api/organizations/{id}/member-roles
POST   {UDIBO_ISSUER}/api/organizations/{id}/invitations
GET    {UDIBO_ISSUER}/api/organizations/{id}/invitations
DELETE {UDIBO_ISSUER}/api/organizations/{id}/invitations/{invitationId}
GET    {UDIBO_ISSUER}/api/organizations/{id}/members/{userId}/roles
POST   {UDIBO_ISSUER}/api/organizations/{id}/members/{userId}/roles
DELETE {UDIBO_ISSUER}/api/organizations/{id}/members/{userId}/roles/{roleId}
```

**The credential is the signed-in person's own access token** — the same one
this app already spends on `/api/memberships` and `/api/check`, forwarded by
`udibo/tenant-api.ts` exactly as those two forward it. No `identity:*` scope, no
dashboard access, and no machine credential: a `client_credentials` token is
refused `403` on every verb, create included, because it holds no membership to
act through. None of these screens needs an administrator's credential.

**Authority is the caller's own accepted membership**, decided by your tenant on
every request, and your screens do not get a vote: any tier reads the
organization and its members, `owner` or `admin` invites and renames, `owner`
deletes. Creating needs only a signed-in person. Below the read tier every
refusal is the same `404` — malformed id, unknown id, another tenant's, somebody
else's — so this API cannot be used to learn which organizations exist, and
`routes/api/main.ts` hands that answer back untouched rather than inventing one
of its own.

**Joining one is this app's screen too.** Give your tenant a home URL of
`{your app origin}/invitation` (**Settings** → **Branding**; it is accepted on
the origin of a registered redirect URI, which `APP_ORIGIN` is) and the
invitation email opens **this app** at
`{homeUrl}?organization-invite=<offerId>`, where `routes/invitation.tsx` and its
loader do four things:

```
GET  {UDIBO_ISSUER}/api/organizations/offers
POST {UDIBO_ISSUER}/api/organizations/offers/{offerId}/accept
```

- **Reads the offer off the query.** An offer id is a uuid and nothing else;
  anything else is the `invalid` outcome, the rule your tenant's own page
  applies, and is never rendered as something to accept. That is not tidiness:
  the accept call is built from this value, so a crafted one that escapes the
  path (`../projects/<id>/archive?`) would aim another route of this app at
  whoever opened the link and spend their session on it. With no offer named at
  all the page redirects — to the link's destination when it has one, else the
  dashboard. An emailed link is opened by a browser with no session here, so a
  link naming an offer goes through **this app's own** `/auth/login` with a
  continuation back to this page — never to your tenant's hosted invitation
  page, which is the surface this landing replaces.
- **Lists what is waiting** through `/api/offers`, this app's relay of the two
  verbs above, forwarding the invitee's own token exactly as the roster and the
  membership listing do. Each offer names its organization and a readable role,
  and an address the account has not verified is named rather than silently
  dropped, because invitations to it stay hidden until it is.
- **Accepts the one the link named**, and only if the listing came back with it:
  the link says which of the invitee's **own** offers to spend, and holding
  somebody else's id is not a reason to send their offer anywhere. Then it
  offers "Continue acting in …" — `/auth/login?organization=<id>`, the same
  authorize parameter the switcher uses, so the person lands in the organization
  they just joined.
- **Renders the outcome word.** Accepting answers a `200` whose `status` is
  `accepted`, `invalid`, `expired` or `wrong-account`. These are outcomes to
  show a person, not errors: the relay hands the word back untouched and the
  page says what each one means.

The split between the two files is deliberate. `routes/invitation.ts` answers
**before any JavaScript runs** — which is what makes the hop through this app's
own sign-in and the check on the link's destination things a slow or broken
bundle cannot skip — while the listing and the accept are the page's own `fetch`
calls carrying the session cookie and the CSRF header, the same way every other
screen here talks to `/api/*`.

**Accepting is still bound to the person, never to the link**, and owning the
page does not widen that. Your tenant converts an invitation only for the
verified holder of the address it was sent to, a pending grant only for its own
subject, and either only into a live organization — the API runs the same
functions the hosted page runs. So a forwarded link is worth nothing to whoever
receives it, and the id of somebody else's offer answers `wrong-account` or
`invalid` rather than joining them to anything. A machine credential is refused
`403` on both verbs, as on every other organization verb.

**The hosted page is the fallback, and it stays.** A tenant that has set no home
URL — and any email sent before you set one — opens
`{UDIBO_ISSUER}/organization-invite?id=…`, and that round trip still ends here.
The suite drives both. It is also the acceptance path that works **without
JavaScript**: the BFF refuses a credentialed request that carries no `x-csrf`
header, which a plain form post cannot set, so the Accept form here needs script
where the hosted page's does not.

**The session cookie is `SameSite=Lax` here, and that is the landing's doing.**
The toolkit defaults it to `Strict`, which a browser withholds on the whole
redirect chain coming back from your tenant — and `routes/invitation.ts` reads
the cookie to decide whether the person is signed in _before_ it renders. With
`Strict` the landing cannot see the session it was just given, sends the person
to `/auth/login` again, and loops until the browser gives up. `Lax` is what a
top-level navigation from your tenant can carry; the `x-csrf` header the BFF
requires on every credentialed request is what stands behind it, and a
cross-site form post still cannot ride the cookie. `Strict` suits an app that
never reads the session on a document request; this one does.

**`return_to` on the landing link is data, not an instruction.** Your tenant
validated it once, against your registered redirect URIs, when the invitation
was written, and hands it over unchanged; nothing checks it again on the way in,
and the accept call never sees it. `routes/invitation.ts` **validates it against
`APP_ORIGIN`** and keeps the path, dropping anything else — the honour-it-or-
ignore-it choice the API documentation leaves you, made on purpose rather than
by forgetting.

The rest of running an organization is the same surface, and this app relays it
too. **Organization settings** renames the organization and changes its handle
(`PATCH`, any manager) and deletes it (`DELETE`, owners only — an admin is
refused `403`, and an organization that still holds a role on something in your
tenant `409`). **Members** lists invitations beside the roster, withdraws one
(`DELETE …/invitations/{id}`), and removes a person. Removal is the one relay
that composes several tenant calls: a person holds **one membership row per
role** (`owner`, `admin`, `member` are separate grants, and the Invite dialog
adds a second row when it offers an existing member another role), the roster
lists one row per **accepted** grant, and any row left keeps them a member. So
this app's `DELETE /api/organizations/{id}/members/{userId}` reads the roster
and revokes every accepted row that names the person through
`DELETE …/members/{userId}/{role}`, owner rows first; the tenant refuses an
owner row to an admin (`403`) and the last owner to anyone (`409`), and a
refusal stops the removal there, so an admin reaching for an owner removes
nothing. What the roster cannot show is the tenant's to clean up: revoking the
last accepted row is what removes the person, and in that same step the tenant
withdraws every offer still open to them in the organization — including an
owner offer an admin could not have withdrawn — and ends the application roles
they held there, so nothing is left for them to accept their way back in with
and a later invitation grants only what it names. It refuses the caller's own id
outright (`400`), because revoking the row they manage with would strand the
rest half-done — the page hides Remove on your own row for the same reason.
Every one of these relays hands back what the tenant answered, and a plain
member gets the same `404` for all of them that an unknown organization gets.
Defining the organization's own roles is the one family left unwired; it takes
the same token and the same tiers, listed in
[`/docs/identity/organizations`](https://www.udibo.com/docs/identity/organizations).

**What the roster cannot show.** The tenant lists accepted rows only, and the
invitations listing covers offers to addresses that had **no account** when they
were invited. An offer to an address that already has an account is a pending
membership row instead — nothing conferred until they accept — and no
caller-relative read lists those, so a teammate invited by an existing address
appears nowhere until they accept, and a manager cannot withdraw that offer from
here except by removing the person, which sweeps it — and only when the person
is already a member of some tier: an offer to an account that is **not** a
member cannot be withdrawn from this app at all, because removal answers `404`
before it looks for offers. The two screens say "invitations", not "everything
outstanding", for that reason.

**Refusals are worded by this app, never quoted.** A relay's answer carries the
tenant's own `detail` for you to read in the network tab; the screens map the
status of each action to a sentence of their own, because the tenant's sentence
names tenants, grants and ids, and this app's own `502` names the endpoint that
failed. Neither belongs in front of an end user.

Granting one of **your** application roles to a member who has already joined is
`POST …/members/{userId}/roles` with `{ "roleId" }`, and its `DELETE` twin takes
it away; `routes/app/settings/members/[userId].tsx` is the **App access** screen
built on them, one per member, linked from the roster. It reads two answers your
tenant gives a screen for exactly this: `member-roles` names each application
role with the `id` the grant takes (the built-in tiers carry none — they are
constants, not rows, and nothing to grant), and `GET …/members/{userId}/roles`
lists what the member already holds here, so the picker offers only what they
lack and each held role gets its own Revoke. A held role with no `id` is a
built-in one another surface placed, and is revoked by its slug. The screen
shows its controls only to an owner or admin, from the roles on the caller's
membership — a hint, not a check. The roster read it starts from is open to any
member; the held-roles, member-roles, grant and revoke calls are manager-only on
your tenant, and a plain member who sends one is refused there with the `404` an
unknown organization gets. A plain member who opens the URL sees the screen's
own "cannot manage app access" state instead, because the screen sends no
request for them. The stand-in tenant behind `deno task demo` answers all of
them, and the demo makes ada Project lead in Acme through the same grant. There
is no hosted organization page to send your people to either: on your tenant's
host `/organizations` redirects to Udibo's own site, so a link there would take
them out of your product.

**The invitee comes back either way.** The invitation `POST` passes a
`return_to` of this app's own `APP_ORIGIN`, so the link the tenant emails
carries it on both shapes. On the hosted fallback it is where acceptance sends
the person — `${APP_ORIGIN}/` with `organization-invite=accepted` appended,
instead of finishing on a page of ours with no way home; on this app's own
landing it is handed over as the hint above. The tenant validates that
destination against the redirect URIs you registered: an absolute URL is
accepted only when its origin — scheme, host and port — is one of your live
applications' registered callbacks, which is why `APP_ORIGIN` qualifies
(`${APP_ORIGIN}/auth/callback` is registered) and an attacker's URL does not. On
the hosted page a destination that does not qualify is dropped in silence and
the person finishes on that page; on the invitation `POST` it is refused `400`
under `return_to`, because a program can act on a refusal where a person
mid-flow cannot. Neither can become an open redirect off a page wearing your
branding — and neither can this app's landing, which drops what it cannot vouch
for.

For reading, `GET /api/memberships` and `POST /api/check` both run on your
tenant's own host and authenticate the person's own credential, and this app
uses them for everything else it shows.

## The webhook consumer

`POST /webhooks/udibo` is deliberately outside the BFF. A delivery arrives from
your tenant's servers with no session and no bearer token, so its **signature**
is the only thing that authenticates it, and `udibo/webhook.ts` is the part you
must not simplify. Four rules it implements that a shortcut would drop:

- Sign the **raw body bytes**, before any parse. Parsing and re-serializing
  changes them.
- The signature header is a **list**. Accept the delivery if **any** entry
  matches — writing `split(" ")[0]` works today and breaks the day a delivery
  carries two.
- Reject a timestamp more than **5 minutes** from your clock, and compare in
  constant time. That, plus binding the delivery id and timestamp into the
  signed string, is what stops a captured request being replayed.
- **Deduplicate on `udibo-webhook-id`, never on the payload's `id`.** The header
  is one delivery and every retry of it repeats; the payload's `id` is the
  originating event, which a **replay** deliberately reuses. Dedupe on the
  payload id and every replay you ask for is silently swallowed.

The feed is scoped to the caller's organizations on read: it holds every
organization in the tenant, and one customer must not see another's.

Registering the endpoint is a dashboard job — **Developers** → **Webhooks**, URL
`{your app origin}/webhooks/udibo`, subscribed to `admin.organization.*`. The
signing secret is handed to you unprompted once, at creation, and can be
revealed again from the endpoint's own page; put it in `UDIBO_WEBHOOK_SECRET`.
The management API does not accept a credential your application can mint, so it
cannot register the endpoint for you.

Two operational numbers worth knowing before you wonder why nothing arrived:
first delivery waits on the drain interval, which is **up to about 15 minutes**
today, and a rotated signing secret keeps signing beside its replacement for 24
hours — deploy the new value to `UDIBO_WEBHOOK_SECRET` inside that window.

The root middleware uses `requestLogger()` from `@udibo/oauth2/hono/log`.
Request and response lines retain paths and parameter names while redacting
every query value, including callback `code` and `state`. Configure proxy and
tracing logs separately.

## Sessions that survive a restart

The BFF keeps its sessions in this app's own `sessions` table, through
`data/session-store.ts`, rather than in the toolkit's encrypted cookie. The
cookie-only store needs no database, and that is the whole of its appeal: its
`destroy` cannot end a session, because the cookie _is_ the session and a copy
of it keeps working until it expires — sign-out clears one browser and nothing
else, and a deployment cannot end a session it has learned is compromised. A row
in your database can be deleted, so here sign-out is a server-side fact, a
restart keeps everyone signed in, and every instance on the database answers the
same cookie. The table is built so that reading it gains an attacker little: the
cookie value is a 256-bit random secret stored only as its SHA-256, so the rows
cannot be turned into working cookies, and the session — tokens, claims and all
— is one AES-256-GCM ciphertext under a key derived from `SESSION_SECRET` with a
fresh nonce per write, bound to its own row, so the rows cannot be turned into
tokens either. `SESSION_SECRET` accepts a list so the key can rotate without a
sign-out: the first entry seals, every entry opens, and the old one can go once
the 14-day session lifetime has passed. Expired rows are simply ignored by every
read and purged on the next sign-in, so there is no job to schedule.

## Product pages

The public landing renders its heading and sign-in link on the server. A cookie
redirects `/` into `/app/projects`; `/app` sends visitors without one to sign-in
and preserves their destination. Cookie presence helps navigation only. API
routes continue to authenticate and authorize every request.

A signed-in page also renders on the server. The root middleware
(`oauth2/session-page.ts`) calls `bff.readSession(c)`, which answers what
`GET /auth/session` answers the browser: whether the session is live, and who it
is for. A session past its lifetime, or one whose row is gone, reads as signed
out. The root loader returns that state, and `routes/main.tsx` passes it to the
provider as `initialState`, so the first response carries the workspace shell
and the person's name, and a cookie whose session ended gets "Your session
ended" with a Sign in link rather than a blank shell. The state is display-only:
the person's id and username, the id of the organization the session acts in
(which is how the switcher marks the active one once `/api/organizations`
answers), whether a session is live, and when its access token lapses. It
carries no token, no cookie value and no copy of the permissions, and nothing
authorizes from it — `/api` still introspects the token on every request, which
is why Archive is allowed in Acme and refused in Initech without the page ever
deciding. Pages built from it are sent `Cache-Control: private, no-store`.

What each project, member and organization shows still loads after hydration,
through `/api`. Loading, empty, error and retry states sit alongside the content
they affect; writes retain input on failure and prevent duplicate submission.
Destructive actions require confirmation and move focus back into the page after
their controls disappear.
