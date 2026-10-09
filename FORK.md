# Making b2b-saas yours

## Get a copy

This repository is private during beta. If you have access, clone it:

```bash
git clone https://github.com/udibo/b2b-saas-starter.git my-app
```

Its `deno.json` already carries the two settings Deno accepts only at a
repository root. Keep them:

```json
"minimumDependencyAge": { "age": "P3D", "exclude": ["jsr:@udibo/*"] },
"nodeModulesDir": "auto"
```

The first refuses a third-party release in its first three days, which is when a
compromised one is most often caught; the second gives the build the local
`node_modules` its Tailwind toolchain loads a native addon from.

Then, inside `my-app`, install it, check it and build it:

```bash
deno install
```

```bash
deno task check
```

```bash
deno task build
```

The repository's GitHub Actions workflow runs these three steps and the tests on
every push to `main`, so they are what a copy can do.

Try `deno task demo`, then follow the [README](README.md) to connect your
tenant.

## Make it look like yours

- **`brand.ts`** owns the product name, tagline, support address and page-title
  helper. The API realm is derived from the name and remains safe for headers.
- **`components/logo.tsx`** is the inline mark; it follows the surrounding text
  color through `currentColor`.
- **`public/favicon.svg`** is the browser-tab icon.
- **The `@theme` block in `main.css`** owns the palette and font stacks. Keep
  the system-dark and explicit `.dark` overrides in sync when changing colors.
  `components/ui.test.tsx` checks contrast in both themes.

The theme follows the visitor's OS setting. To pin light or dark, export
`htmlProps = { className: "light" }` or `htmlProps = { className: "dark" }` from
`routes/main.tsx`.

## First edit

In your standalone copy, change `APP_NAME` and `TAGLINE` in `brand.ts`, replace
both marks, and change the accent in `main.css` in all three palette blocks. Add
`routes/app/help.tsx` for your team's help page, using `pageTitle` and
`PageHeader` so it has a product title and one heading. The `/app` navigation
guard covers it; keep sensitive data behind an authorized `/api` route.

Run `deno task check`, `deno task build`, and `deno task test`. Open the
landing, Projects, and your Help page at desktop and mobile sizes in both
themes. Check the browser titles, tab icon, support link, keyboard focus, and an
unavailable project. A signed-out request to `/app/help` should redirect to
sign-in with that page as its return destination.

After connecting your tenant, remove the demo-only files listed below and run
the same checks, build and tests again. Keep the fake-tenant tests: they verify
your application independently of the optional demo launcher.

## Rename

- **The service name.** `OTEL_SERVICE_NAME` is `udibo-b2b-saas-starter` in
  `.env` and `b2b-saas` in the `Dockerfile`; the `dev` and `build` tasks in
  `deno.json` export their own (`dev`, `build`), which win over `.env`. The
  image tag in the README's `docker build` is `b2b-saas`.
- **The local database.** `POSTGRES_DB` in `compose.yaml` and the database in
  `.env`'s `DATABASE_URL` are both `b2b_saas`. Change them together.
- **Your permissions.** `projects:read`, `projects:write` and `projects:archive`
  are this starter's vocabulary. They appear in `routes/api/main.ts` and in the
  README's tenant setup; register your own in your tenant under the same names
  you use in code.

## Replace

- **`db/schema.ts`, `data/`, and `db/migrations/`.** The projects and the
  activity feed are examples. Write your tables, delete the committed
  migrations, and generate yours with `deno task db:generate initial`. Keep two
  shapes: the `sessions` table and `data/session-store.ts`, which the BFF keeps
  your people's sessions in, and `data/activity.ts`'s rule that webhook
  deliveries deduplicate on the **delivery** id, not the event id.
- **`routes/index.tsx` and `routes/app/`.** The first is the public landing; the
  second contains Projects, project details, Activity, organizations and
  Settings. Replace these with your product pages.
- **The `/api/projects` routes.** The list uses scoped permissions; create takes
  its organization from the credential, never from the body; detail and archive
  ask about the named project's organization. Preserve each boundary while
  replacing the example domain.

## Delete once you have a tenant

Delete `demo.ts`, `demo.test.ts`, `db/seed.ts`, the `demo` and `db:seed` tasks
and the `demo` permission set in `deno.json`, and `demo.test.ts` from the `test`
task. The application does not import them. Keep `app.test.ts` and its
fake-tenant tests.

## Keep

- **`oauth2/`, `routes/auth/`, `api-client.ts`, and `config.ts`.** Hosted
  sign-in through the BFF, the cookie-plus-CSRF-header convention, and
  configuration that fails the boot when a value is missing.
- **`oauth2/session-page.ts`.** Each page request reads its session on the
  server, so a signed-in page renders signed in without JavaScript. It passes
  the page the person's id and username and the id of the organization they act
  in, and nothing else from the session. If you show more, add display fields to
  `displayState`; never a token or a cookie value, and never something the page
  then authorizes from. Authorization stays in `/api`. Keep the
  `Cache-Control: private, no-store` it sets. It skips only paths no page
  renders the session on (`/api`, `/auth`, `/build`, `/healthz`, and the files
  that exist in `public/`), decided on the decoded path routing uses. A missing
  path under one of those prefixes still reaches the catch-all not-found page,
  which renders signed out and carries no personal data.
- **`data/session-store.ts` and the `sessions` table.** Sessions in your
  database, encrypted under `SESSION_SECRET`, so a restart keeps people signed
  in and sign-out ends the session on the server. Replace the store only with
  one that keeps those two properties.
- **`udibo/`.** Every call to your tenant goes out with the signed-in person's
  own token, never a credential of this app's, and every organization is named
  by its id.
- **`routes/webhooks/` and `udibo/webhook.ts`.** A delivery is verified before
  anything is stored. Replace what it stores, not the check.
- **`routes/invitation.*`.** The landing your tenant's invitation emails open,
  and the check that it only ever sends a person to this app's own pages.

## Production configuration

Put development secrets in `.env.local`; keep `.env` limited to non-secret local
defaults. Production uses environment variables and `deno task serve:prod`.
Preserve `/healthz`, the container's unprivileged user and its health check.
`production.test.ts` exercises the production task with a failing test loader
and verifies that its private error details do not reach the response.

## Tests

Keep `app.test.ts`: `deno task test` runs this starter's own tests, and they
come with the fork. They start the app against a fake tenant from
`@udibo/oauth2/testing`, on a throwaway database created on `DATABASE_URL`'s
server, and cover sign-in, the claim-gated project list, the archive check and
the webhook consumer. They need a running Postgres — `docker compose up -d` —
and nothing else. `components/pages.test.tsx` tests loading, failures, retries,
empty states, duplicate submissions and keyboard focus. Its API transport is
scoped to each React tree through `ApiContext`; it never replaces global fetch.
Grow these tests with your routes.

The fake answers what an app asks a tenant for — sign-in, introspection,
UserInfo, memberships and `/api/check` — and Udibo runs one contract suite
against both it and the real identity service, so the two answer alike. It also
models the organization API used by the demo. Its people and memberships live in
memory, and it sends no email or webhooks. Validate those deliveries against
your real tenant.

## Leaving

What your people rely on lives in two places:

- **In your tenant:** the people, the organizations and their members and
  invitations, the permissions `projects:read`, `projects:write` and
  `projects:archive`, the roles carrying them, and who holds which role in which
  organization. The dashboard's **Export** page, **Download directory export**,
  returns all of it in one NDJSON file: `user`, `organization`,
  `organization_membership`, `organization_invitation`, `organization_role`,
  `permission` and `role_assignment` records, and your `application` records. It
  holds no password hashes; the
  [export guide](https://www.udibo.com/docs/identity/export) says what it does
  and does not carry, and what to plan for sign-in after a move.
- **In this app's own database:** every project, keyed by the tenant's
  organization id, and the team activity feed, one row per webhook delivery it
  verified. It is your Postgres; `pg_dump` takes it. The `sessions` table holds
  only signed-in browsers, so leaving it behind just signs people out.

A move keeps your projects and needs the new identity provider to issue tokens
that carry an organization id and the permissions, or a mapping from your
tenant's organization ids to its own. The organization screens, the live
`POST /api/check` and the webhook endpoint call your tenant today
(`udibo/tenant-api.ts`, `udibo/webhook.ts`), so each needs the new service's
equivalent.

## What is where

```text
config.ts            # the seven environment values, read once at startup
api-client.ts        # how this app's pages call this app's API: cookie + CSRF header
names.ts             # the rule for a project or organization name, shared by forms and API
oauth2/
  server.ts          # server-only: discovery client + BFF + introspection resource server
  session-page.ts    # server-only: reads the session for each page, display fields only
  browser-client.ts  # browser-safe: the BffClient for the React provider
udibo/
  tenant-api.ts      # the tenant's memberships, /api/check and organization API, with the caller's own token
  webhook.ts         # the signature verifier — the half you own
db/
  schema.ts          # this app's own tables — replace them with yours
  mod.ts             # the Drizzle client on DATABASE_URL
  migrate.ts         # applies db/migrations            -> deno task db:migrate
  seed.ts            # the demo's sample projects       -> deno task db:seed
  migrations/        # generated by `deno task db:generate <name>`
data/
  projects.ts        # this app's domain rows, on Postgres
  activity.ts        # the webhook-fed feed, and the delivery-id dedupe
  session-store.ts   # the BFF's sessions, encrypted in the sessions table
routes/
  main.ts            # logging, the session read and development-panel loader
  main.tsx           # root layout — <OAuth2Provider> wraps the app, seeded from the loader
  index.tsx          # public landing; index.ts redirects existing sessions into /app
  app/               # workspace pages and the signed-out navigation guard
  invitation.tsx     # the invitation landing the emails open  -> /invitation
  invitation.ts      # its loader: who is asking, and where they may be sent next
  auth/main.ts       # the BFF's browser endpoints        -> /auth/*
  api/main.ts        # this app's protected API            -> /api/*
  webhooks/main.ts   # the signature-verifying consumer    -> /webhooks/udibo
demo.ts              # app + local stand-in tenant        -> deno task demo
main.ts, main.tsx    # auto-generated by `deno task build`
compose.yaml         # a local Postgres                  -> docker compose up -d
Dockerfile           # the production image              -> docker build
drizzle.config.ts    # where db:generate reads the schema and writes migrations
```

There are no sign-in, sign-up, consent, or token routes here — those are your
tenant's. What your people see on them (password, social connectors,
passwordless, MFA) is your tenant's configuration, not this app's code.
