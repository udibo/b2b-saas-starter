# B2B SaaS starter

A multi-organization project workspace on Deno, React and Postgres. Try the app
without an account, then connect your own identity tenant and replace the sample
projects with your product's data.

![The signed-in Projects page, as `deno task demo` serves it: a sidebar with Projects, Activity and Settings and the signed-in person's name, and Acme's two sample projects beside a New project link.](docs/screenshot.png)

## What you get

- **A demo that needs no account.** `deno task demo` runs the app against a
  stand-in identity tenant on your machine, with four people and two
  organizations to sign in as.
- **Sign-in on your tenant's hosted pages.** Sign-up, passwords, two-factor and
  social sign-in happen there, so this app renders no credential form. The
  session lives on the server, encrypted in this app's Postgres behind an
  HttpOnly cookie, and the tokens never reach the browser. It survives a
  restart, every instance on the database honours the same cookie, and signing
  out ends it. A signed-in page renders signed in before JavaScript runs (see
  [`docs/why.md`](docs/why.md#product-pages)).
- **Organizations, run from your own screens**
  ([`/docs/identity/organizations`](https://www.udibo.com/docs/identity/organizations)).
  People create, rename and delete organizations, invite teammates and withdraw
  invitations, see who is in each one and remove them, and accept the invitation
  your tenant emails on this app's own `/invitation` page. Each call reaches
  your tenant with the signed-in person's own token, never a credential of the
  app's.
- **Roles you define, assigned inside an organization**
  ([`/docs/identity/permissions`](https://www.udibo.com/docs/identity/permissions)).
  You register `projects:read`, `projects:write` and `projects:archive` and the
  roles that carry them. An owner or admin gives a person a role inside an
  organization from **Settings → Members → App access**, and what that person
  may do moves with it.
- **Your permissions, checked two ways.** Listing and creating projects read the
  `permissions` claim. Archiving a project, and the Archive control on its page,
  ask your tenant live (`POST /api/check`), so a role assigned a moment ago
  already counts.
  [`docs/why.md`](docs/why.md#two-ways-to-authorize-and-when-each-is-right) says
  when each is right.
- **Each organization's data kept apart.** A new project goes into the
  organization the credential names, never one the request body names. A project
  in an organization the person does not belong to answers `404`, the same as
  one that does not exist.
- **Webhooks verified before they are stored**
  ([`/docs/identity/webhooks`](https://www.udibo.com/docs/identity/webhooks)).
  Organization events arrive signed and are checked before anything is written.
  A retried delivery is recorded once. They fill the team activity feed.
- **Pages to build on.** A public landing page, Projects, New project, project
  detail, Activity and Settings, with loading, empty, error and retry states and
  a theme that follows the visitor's light or dark setting. Your product name,
  tagline and support address live in `brand.ts`, your mark in
  `components/logo.tsx`, and your colors in `main.css`.
- **Two deploy paths.** A Dockerfile that runs as an unprivileged user with a
  health check, and the steps for Deno Deploy. A missing setting stops the app
  at startup.
- **Tested.** `deno task test` runs this app's own suite against a stand-in
  identity tenant and throwaway Postgres databases, with Docker and no account.
  This repository's GitHub Actions workflow runs `deno task check`,
  `deno task build` and `deno task test` on every push to `main` and every pull
  request; the runs are at
  [github.com/udibo/b2b-saas-starter/actions](https://github.com/udibo/b2b-saas-starter/actions).
  Upstream, where the starter is developed, its access checks are also
  mutation-tested: each listed check is broken on purpose, and the build fails
  unless a named test catches the break.

Not here yet: a screen for defining permissions and the roles that carry them.
You register those in your tenant's dashboard (see below), and this app assigns
the roles you defined. Team activity fills only from your tenant's webhook
deliveries, so it stays empty until you register the endpoint.

## Try it locally

With Deno and Docker installed, run these commands from your copy:

```bash
deno install
```

```bash
docker compose up -d
```

```bash
deno task demo
```

Open the printed loopback URL and choose **Sign in**. The task builds the app,
creates a separate `b2b_saas_demo` database, applies its migrations, and runs
against a local stand-in Udibo Identity tenant. No account or client credentials
are needed.

| Persona         | What to try                                                                                                                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ada` (default) | Owner and Project lead in Acme, member in Initech. Create a project in Acme, then open one and archive it. Switch to Initech and see read-only projects and no New project. In Acme, **Settings → Members → App access** grants or revokes Project lead. |
| `grace`         | Admin in Acme. Manage teammates; creating and archiving projects are refused.                                                                                                                                                                            |
| `alan`          | Member in Acme. Read projects; creating projects, invitations and archiving are refused.                                                                                                                                                                 |
| `newbie`        | No memberships. Create an organization to get started.                                                                                                                                                                                                   |

Stop the task with Ctrl-C and run `deno task demo grace` to switch person. The
demo's sample projects come from `db/seed.ts`, which only the demo runs; an
organization in your own deployment starts with none until somebody creates the
first. Project changes persist in Postgres across restarts;
`deno task demo --reset` recreates only the demo database. Identity changes,
such as new organizations or invitations, reset on restart. For a custom
`DATABASE_URL`, the task appends `_demo` to its literal database name, which
must be 1–58 UTF-8 bytes. It never resets the database your configuration names.

The stand-in signs in as the selected person without a password or consent
screen. It models the organization API, but sends no email or webhook
deliveries; team activity stays empty. Connecting a real tenant below gives you
those integrations.

## Run it against your tenant

You need a Udibo Identity tenant. [udibo.com](https://www.udibo.com) shows
whether sign-up is open and how to get an account. Until you have one, the demo
above runs on your machine. Once you do, in the dashboard
(`/identity/{tenantId}`):

1. **Developers → Applications → Create application**: type first-party,
   confidential, grants `authorization_code` + `refresh_token`, redirect URI
   `{your app origin}/auth/callback` (for local development, environment
   `development` and `http://localhost:8007/auth/callback`). Create a client
   secret and keep both values.
2. **Access control → Permissions**: register `projects:read`, `projects:write`
   and `projects:archive`.
3. **Access control → Roles**: create two roles — one carrying `projects:read`,
   one carrying `projects:write` and `projects:archive`.
4. **Directory → Users → Create user**: a new tenant has none, so make the
   account you will sign in as. Then open it and, under Roles, assign it the
   `projects:read` role tenant-wide.
5. **Developers → Webhooks**: register `{your app origin}/webhooks/udibo` for
   `admin.organization.*` and copy the signing secret.
6. **Settings → Branding → Home URL**: `{your app origin}/invitation`. This is
   what makes your tenant's invitation emails open this app's own landing rather
   than its hosted page. The field is your tenant's standing answer to "where
   does a signed-in person go when nothing asked for them back", which is why
   this starter points it at a page that **redirects to the dashboard** when the
   link names no invitation — a sign-in that asked for nothing in particular
   passes straight through it. Leave it blank and the hosted page is used
   instead, which also works.

One more step is not in the dashboard at all, because granting one of your roles
inside an organization is that **organization's manager's** job rather than
yours — you define the vocabulary, they decide who gets what. So start this app,
sign in as the end user you just made, and make two organizations from the
dashboard's own **Create organization** form; you own both. Act in **one** of
them, open **Settings → Members**, choose **App access** on your own row, and
grant the role carrying `projects:write` and `projects:archive`. The screen
offers the roles you created under **Access control → Roles** and shows only to
an owner or admin of the organization; your tenant refuses anyone else's request
whatever the screen shows. The role in one organization is what makes creating
and archiving projects succeed there and be refused in the other.
[Organizations, from your own screens](docs/why.md#organizations-from-your-own-screens)
covers the calls behind the screen.

Then start a database and create the tables. `compose.yaml` runs Postgres
locally, and `DATABASE_URL` in `.env` already points at it; to use another
Postgres, set `DATABASE_URL` instead:

```bash
docker compose up -d
```

```bash
deno task db:migrate
```

Create an untracked `.env.local` file with your tenant configuration:

```dotenv
UDIBO_ISSUER=https://<your-tenant-id>.udibo.com
UDIBO_CLIENT_ID=<application id>
UDIBO_CLIENT_SECRET=<client secret>
UDIBO_WEBHOOK_SECRET=<signing secret>
SESSION_SECRET=<session secret>
```

`SESSION_SECRET` is yours to generate — at least 32 bytes of real entropy, for
example:

```bash
deno eval "console.log(btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))))"
```

It encrypts the signed-in sessions this app keeps in its database, tokens
included. To rotate it without signing everyone out, set
`SESSION_SECRET=<new secret>,<old secret>`: new sessions use the first entry,
existing ones still open under the second, and after 14 days — the session
lifetime — every session sealed under the old one has expired and you can drop
it. [docs/why.md](docs/why.md#sessions-that-survive-a-restart) says why sessions
live in the database.

Keep secrets in `.env.local`; `.env` contains only local development defaults.
The development and migration tasks load both files, with `.env.local` taking
precedence. Environment variables you already exported take precedence over both
files. `.env.local` is excluded from Git and the container image.

Then start the app at `http://localhost:8007`:

```bash
deno task dev
```

`APP_ORIGIN` and `DATABASE_URL` are set in `.env` for local development.
`APP_ORIGIN` must be the origin your redirect URI is registered under;
`DATABASE_URL` is the Postgres this app keeps its own data in — its projects and
its activity feed, never anything of your tenant's. Required values are checked
at startup. Only with `APP_ENV=development` may `UDIBO_WEBHOOK_SECRET` be
absent: then the webhook route refuses every delivery and Activity prompts you
to connect webhooks. An unset, misspelled, test or production environment still
requires the secret.

Click **Sign in**: you land on your tenant's hosted sign-in page and bounce back
authenticated. The workspace shows your active organization. Projects opens a
list, empty until somebody creates the first project, with **New project** only
where your role allows it; each project has a detail page with an Archive
confirmation only when allowed. Settings shows your team and the invitations
sent to addresses without an account yet, lets a manager remove a person or
withdraw one of those invitations, grants and revokes a member's roles under
**App access**, renames the organization, and lets an owner delete it; Activity
shows organization updates once webhook deliveries arrive. The authorization
model is explained in [docs/why.md](docs/why.md).

## Telemetry

`.env` turns on Deno's built-in
[OpenTelemetry](https://docs.deno.com/runtime/fundamentals/open_telemetry/)
export (`OTEL_DENO=true`). It sends traces, metrics and logs over OTLP/HTTP to
the `OTEL_EXPORTER_OTLP_ENDPOINT` it sets, `http://localhost:4318`. This starter
bundles no collector, so nothing receives them until you run one. To see them
locally, start Grafana's all-in-one collector, then open Grafana at
<http://localhost:3000>:

```bash
docker run -p 3000:3000 -p 4317:4317 -p 4318:4318 grafana/otel-lgtm:0.8.1
```

Set `OTEL_DENO=false` in `.env.local` to turn it off. `deno task demo` always
runs with it off.

## Deploy it

Two paths, documented. Both take their configuration from the environment and
apply migrations as a release step, before the new version serves traffic.
Register the production origin on your tenant first: its
`{APP_ORIGIN}/auth/callback` redirect URI on the application, and its
`{APP_ORIGIN}/webhooks/udibo` endpoint under **Developers → Webhooks**.

`serve:prod` reads no env file, so production takes every `OTEL_*` value from
its environment, not from `.env`. The image sets `OTEL_DENO=true`: add
`-e OTEL_EXPORTER_OTLP_ENDPOINT=<your collector's OTLP/HTTP URL>` to receive the
telemetry, or `-e OTEL_DENO=false` to export none. On Deno Deploy, set the same
variables in the app's environment, or leave `OTEL_DENO` unset.

### With Docker

The `Dockerfile` builds an image that serves on port 8007:

```bash
docker build -t b2b-saas .
```

Apply migrations against the production database, then start it:

```bash
docker run --rm -e DATABASE_URL=<postgres url> b2b-saas deno task db:migrate
```

```bash
docker run -p 8007:8007 \
  -e APP_ENV=production \
  -e APP_ORIGIN=https://app.example.com \
  -e UDIBO_ISSUER=https://<your-tenant-id>.udibo.com \
  -e UDIBO_CLIENT_ID=<application id> \
  -e UDIBO_CLIENT_SECRET=<client secret> \
  -e UDIBO_WEBHOOK_SECRET=<signing secret> \
  -e SESSION_SECRET=<session secret> \
  -e DATABASE_URL=<postgres url> \
  b2b-saas
```

The image runs as the unprivileged `deno` user. Its health check calls
`/healthz`, which returns `ok` without contacting your tenant or database. The
image sets production mode and runs `serve:prod`'s command, which loads no env
files; `.dockerignore` keeps both `.env` and `.env.local` out of the image.
Missing required values fail at startup, and unexpected server error details
stay out of browser responses. The build caches every dependency, and the
container starts with `--cached-only`, so it boots without network access to a
package registry. A dependency the build did not cache fails the boot and names
the module.

### With Deno Deploy

1. Create an app in your Deno Deploy organization and set the eight values above
   in its environment. `DATABASE_URL` must be a Postgres that Deno Deploy can
   reach. Set `APP_ENV=production` explicitly; use `deno task serve:prod` as the
   runtime command.
2. Build for production:

   ```bash
   deno task build:prod
   ```

3. Remove `public/build` from `.gitignore` in the environment you deploy from.
   The build output is generated, and the Deploy CLI uploads what `.gitignore`
   does not exclude, so without this the app deploys with no client bundle.
4. Apply migrations:

   ```bash
   DATABASE_URL=<postgres url> deno task db:migrate
   ```

5. Deploy:

   ```bash
   deno run -A jsr:@deno/deploy@0.0.9904 --org <your org> --app <your app> --prod
   ```

## Next

- [`docs/why.md`](docs/why.md) — why it is built this way: the two ways to
  authorize, organizations from your own screens, the webhook consumer. Read it
  before you change the parts it covers; delete it whenever you like.
- [`FORK.md`](FORK.md) — making it yours: what to rename, what to delete, and
  what to keep.
