# B2B SaaS starter

A multi-organization project workspace on React Router, Hono and Postgres that
signs people in through your Udibo Identity tenant. Connect your tenant, then
replace the sample projects with your product's data.

[Set up your tenant](#set-up-your-tenant) · [Run locally](#run-it) · [Make it yours](#make-it-yours) · [Walkthrough](https://www.udibo.com/docs/identity/b2b-saas-template)

## What you get

- **Sign-in on your tenant's hosted pages.** Sign-up, passwords, two-factor and
  social sign-in happen there, so this app renders no credential form. The
  session lives on the server, sealed in this app's Postgres behind an HttpOnly
  cookie, and tokens never reach the browser. It survives a restart, every
  instance on the database honours the same cookie, and signing out ends it. A
  signed-in page renders signed in before JavaScript runs.
- **A notice during a support session.** If your application turns on support
  sessions, a person on your team who is signed in as someone in the Udibo
  dashboard can open this app as them. The session's `act` claim names who is
  acting, the page session carries it as `actor`, and every signed-in page
  shows a notice. The session ends when the support session does. Read `actor`
  to limit what support may do here.
- **Organizations, run from your own screens.** People create, rename and
  delete organizations, invite teammates and withdraw invitations, see who is in
  each one and who has not joined yet, remove them, grant the roles you define inside one organization
  (**Settings → App access**), and accept an emailed invitation on this app's own
  `/invitation` page. Each call reaches your tenant with the signed-in person's
  own token, never a credential of the app's.
- **Permissions checked two ways.** Listing and creating projects read the
  `permissions` claim the session's token carries for the organization it acts
  in. Archiving a project asks your tenant live (`POST /api/check`), so a role
  granted a moment ago already counts.
- **A refused check is "not yet", not an error.** If your tenant answers the live
  check with `429`, the app answers `429` too with the tenant's `Retry-After` and
  grants nothing. It never retries for you. A rate limit clears after the
  seconds `Retry-After` names, and a monthly or daily usage limit on hosted
  checks sets `Retry-After` to the reset itself, so a client should wait that
  long and not retry in a loop. Any other answer but `200` is still a `502`.
- **Each organization's data kept apart.** A new project goes into the
  organization the credential acts in, never one the request names. A project in
  an organization the person does not belong to answers `404`, exactly like one
  that does not exist.
- **Webhooks verified before they are stored.** Organization events arrive
  signed; the signature is checked over the raw bytes, the timestamp against a
  five-minute window, and a retried delivery is recorded once. They fill the
  Activity feed.
- **Request bodies bounded before anything reads them.** A body over 64 KiB,
  or 16 KiB for a webhook delivery, is refused with `413` before sign-in, the
  API's token check, the signature check or a page action reads it
  (`requestBodyLimit` in `server/app.ts`). Raise the limit there if a form you
  add legitimately sends more.
- **Pages to build on.** A landing page, Projects, New project, project detail,
  Activity and Settings, with loading, empty, error and retry states, light and
  dark themes, and forms that work without JavaScript.

## What you need

- Node.js 26 and pnpm.
- A Postgres database. With Postgres running locally, use
  `createdb -h localhost -U postgres b2b_saas` once or point `DATABASE_URL`
  at an existing empty database. The example uses `postgres:postgres@localhost:5432`.
- A Udibo Identity tenant. [udibo.com](https://www.udibo.com) shows how to get
  one.

## Set up your tenant

In your tenant's dashboard (`/identity/{tenantId}`):

1. **Developers → Applications → Create application**: first-party,
   confidential, grants `authorization_code` and `refresh_token`, opaque access
   tokens, redirect URI `{APP_ORIGIN}/auth/callback` (locally,
   `http://localhost:8007/auth/callback` with environment `development`).
   Keep the defaults under **Organization at sign-in**: **Remember last used**
   with **Allow personal use** on (below). Create a client secret and keep
   both values.
2. **Access control → Permissions**: register `projects:read`,
   `projects:write` and `projects:archive`.
3. **Access control → Roles**: create one role carrying `projects:read` and
   another carrying `projects:write` and `projects:archive`.
4. **Directory → Users**: create the account you will sign in as, and assign it
   the `projects:read` role tenant-wide.
5. **Developers → Webhooks**: register `{APP_ORIGIN}/webhooks/udibo` for
   `admin.organization.*` and copy the signing secret. Your tenant cannot reach
   `localhost`; use a tunnel or a deployed preview for this step.
6. **Settings → Branding → Organization invitation URL**: `{APP_ORIGIN}/invitation`,
   so invitation emails open this app's own landing page. Left blank, they open your tenant's
   hosted page instead, which also works.

Then give yourself the write role inside one organization. Start the app (below),
sign in, and create two organizations from **New organization**; you own both.
This app never shows **App access** on your own row, so nobody can grant
themselves a role, and the first grant comes from your tenant's dashboard:
**Directory → Organizations →** one of the two **→ Members →** your row **→ App
roles**, and assign the role carrying `projects:write` and `projects:archive`.
Creating and archiving projects now succeed in that organization and are refused
in the other. From then on, an owner or admin grants teammates their roles from
this app's own **Settings → App access**.

**App access** offers only the tenant-wide roles that confer at least one of
this app's permission keys, the list in `server/permissions.ts`. The app sends
those keys as `permission` parameters on
`GET /api/organizations/{id}/member-roles`. So when other products share your
tenant, their roles stay out of this app's picker, and a role that bundles
keys from this app and another product is offered here as well. Add a key to
that list when the app starts checking it. Settings still reads the unfiltered
list, so it shows the name of every role a member or an invitation holds,
including another product's role. The app's own route serves both reads:
`/api/organizations/{id}/member-roles?scope=app` returns the filtered list,
and the same path without `scope` returns every role. The list only shapes what the
picker shows. Your tenant still decides each grant by its own rule: an owner
or admin may grant any tenant-wide role, including one this picker leaves
out.

### Which organization a sign-in acts in

**Sign in** names no organization, so your tenant settles one while the person
signs in:

- **No organization yet:** they sign in as Personal without being asked, and
  can create an organization or accept an invitation from here.
- **One or more organizations:** the first time, your tenant asks which
  organization to use this app with, offering Personal too, and remembers the
  answer for the next sign-in. If that organization stops being available to
  them, they are asked again.

Personal stays on because a person with no organization must still be able to
sign in to create one or accept an invitation. Turned off, that person would
see a page saying the app needs an organization instead.

Choosing an organization from the workspace's **Organizations** list signs in
again naming it (`/auth/login?organization=<slug>`). A named organization is
never asked about and does not change the remembered answer, so the next fresh
sign-in still starts where the person last chose on your tenant's page.

Nothing here changes that remembered answer. This app is first-party and shows no
consent screen, so it is not on the person's **Connected apps** page, and `/auth/login` forwards only
`organization`. To offer it, add `prompt` to `forwardedParams` in
`server/oauth2.ts` and link to `/auth/login?prompt=select_organization`: your
tenant shows its page again and remembers the new answer.

## Run it

```bash
pnpm install --frozen-lockfile
pnpm env:init
```

`pnpm env:init` creates `.env` from `.env.example` and leaves an existing
file untouched. It generates a fresh
`SESSION_SECRET` for this app. Check `DATABASE_URL` and fill in the tenant
settings below before starting the server. Keep `.env` out of Git.

```bash
pnpm db:migrate
pnpm dev                # http://localhost:8007
```

| Variable               | Value                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `UDIBO_ISSUER`         | Your tenant's issuer origin, `https://<tenant-id>.udibo.com`                                         |
| `APP_ORIGIN`           | This app's origin; its registered callback is `{APP_ORIGIN}/auth/callback`                           |
| `UDIBO_CLIENT_ID`      | The application's client ID                                                                          |
| `UDIBO_CLIENT_SECRET`  | Its client secret                                                                                    |
| `UDIBO_WEBHOOK_SECRET` | The signing secret of the endpoint at `{APP_ORIGIN}/webhooks/udibo`                                  |
| `DATABASE_URL`         | The Postgres this app keeps its projects, activity and sessions in                                   |
| `SESSION_SECRET`       | At least 32 bytes of entropy that seals sessions and sign-ins in progress; `new,old` rotates it      |
| `APP_ENV`              | Optional. Exactly `development` lets `UDIBO_WEBHOOK_SECRET` be absent, and every delivery is refused |
| `PORT`                 | Optional. Where the server listens; `8007` by default                                                |

Startup lists missing or malformed settings. Use HTTPS for both `APP_ORIGIN`
and `UDIBO_ISSUER`. Local development also accepts HTTP on `localhost`, its
subdomains, `127.0.0.1` and `[::1]`. Generate a session secret with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.
To rotate it without signing everyone out, set `SESSION_SECRET=<new>,<old>`:
new sessions use the first, existing ones still open under the second, and after
14 days (the session lifetime) you can drop the old one.

A sign-in in progress (between **Sign in** and your tenant's redirect back)
is kept in an encrypted cookie in the browser, not on the server: any
instance with the same `SESSION_SECRET` finishes a sign-in another one
started, a deploy mid sign-in loses none, and a browser holds at most three
at once. Its key comes from the first entry, so a sign-in started before a
rotation and finished after it fails and the person signs in again. While
instances with the old and the new first entry serve at once, as in a rolling
deploy, a sign-in that starts on one and finishes on another fails on every
retry until every instance has the new order.

An organization that requires MFA appears in the switcher with a sign-in link
when the current token lacks MFA evidence. The tenant withholds its roles and
returns `step_up_required: true` from `GET /api/memberships`. The starter
excludes that organization from project and activity reads until sign-in succeeds.
An organization can also allow only some sign-in methods
(`allowedSignInMethods` on its policy and its reads). A token whose sign-in
used another method is treated the same way: the switcher shows the sign-in
link, and the tenant's sign-in page offers only the methods the organization
allows.

Refreshing a token preserves its original sign-in evidence. If a refresh
explicitly naming an organization is refused, start an interactive sign-in
for that organization. A refresh that inherits it can succeed with the
organization omitted. A silent authorization request (`prompt=none`) can
answer `login_required` when MFA is owed. To retry a policy write after a
403 with `reason: "step_up_required"`, send the manager through
`/auth/login?organization=acme&prompt=login`, then retry with the newly
issued token. Send the organization id or slug for the policy being changed.

When several instances refresh one session's tokens at the same moment,
`server/session-store.ts` lets one of them refresh under a Postgres advisory
lock and hands the others its result, so the session's refresh token is spent
once. A request that waits longer than `refreshLockWaitMs` (5 seconds) for
another instance's refresh answers `502` and keeps the session; the next
request retries.

Each refresh in flight holds one database connection for as long as it waits
plus the token exchange: up to 5 seconds of waiting, and up to about 30
seconds of exchange when the tenant's discovery document is not cached yet.
Refreshes hold at most half the pool, so the rest stays free for the
refreshes' own reads and writes and for every other request. The pool opens
at most 10 connections per instance (the `pg` default), so 5 sessions refresh
at once and the next waits its turn within the same 5 seconds before it
answers `502`. If you expect more, pass a larger `max` to the pool in
`server/db/client.ts`, within what your Postgres allows across every instance.
A query that finds every connection busy fails after 10 seconds instead of
waiting forever; `connect`'s `connectionTimeoutMs` in the same file sets that.

## Deploy it

Any host that runs Node 26 and reaches Postgres works:

```bash
pnpm install --frozen-lockfile
pnpm build
DATABASE_URL=<postgres url> pnpm db:migrate   # a release step, before traffic
node build/server/index.js                     # with the variables above set
```

Register the production origin on your tenant first: its
`{APP_ORIGIN}/auth/callback` redirect URI and its `{APP_ORIGIN}/webhooks/udibo`
endpoint. `/healthz` answers `ok` without contacting your tenant or database.
Cookies are `Secure` whenever `APP_ORIGIN` is `https`.

## Test it

```bash
pnpm test
```

The server tests create a throwaway `test_<hex>` schema in the Postgres
`TEST_DATABASE_URL` (else `DATABASE_URL`) names, apply the migrations, and drop
it afterwards; the page tests need nothing. `pnpm check` runs the linter, the
formatter check and the type checker.

## Make it yours

- Change the name, headline, tagline and support address in `app/brand.ts`.
  Swap the mark in `app/components/logo.tsx` and `public/favicon.svg`.
- Edit `--accent` and `--accent-ink` in both colour schemes in `app/app.css`.
  Tailwind uses them for links, buttons and focus rings. Check contrast in
  both modes. Restyle shared controls in `app/components/ui.tsx`.
- Start with `app/routes/home.tsx` for the landing page. Replace its
  `Illustration` or remove it and its import. If you change the artwork,
  update the decorative SVG check in `app/routes/workspace.test.tsx`.
  The signed-in layout lives in
  `app/routes/workspace.tsx`.
- `server/db/schema.ts` holds the tables. Replace `projects` and `activity` with
  yours, keep an organization id on every row, and run `pnpm db:generate` for a
  migration.
- `server/api.ts` is where authorization happens. Keep its cross-organization
  refusals and their tests when you change it. A page guard does not protect
  the API.
- `server/session-store.ts` and the `sessions` table go together; nothing in
  them is specific to projects.
- `pnpm-workspace.yaml` refuses any dependency version published less than
  three days ago, `@udibo/oauth2` included: when you raise a version, pick a
  release at least that old, then commit the updated `pnpm-lock.yaml`.
- Delete `LICENSE`, or replace it with your own if you plan to open-source
  your project. This starter is MIT-0, so you owe Udibo no attribution, and a
  private project needs no license file: without one, your code stays all
  rights reserved.
