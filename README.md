# B2B SaaS starter

A multi-organization project workspace on Deno, React and Postgres. Try the app
without an account, then connect your own identity tenant and replace the sample
projects with your product's data.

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

| Persona         | What to try                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ada` (default) | Owner in Acme and member in Initech. Create a project in Acme, then open one and archive it. Switch to Initech and see read-only projects and no New project. |
| `grace`         | Admin in Acme. Manage teammates; creating and archiving projects are refused.                                                                                 |
| `alan`          | Member in Acme. Read projects; creating projects, invitations and archiving are refused.                                                                      |
| `newbie`        | No memberships. Create an organization to get started.                                                                                                        |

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

## What you get

What it assembles, and where each piece is documented:

- **Hosted sign-in through a BFF** — a confidential OAuth2 client resolves your
  tenant's endpoints from
  `{UDIBO_ISSUER}/.well-known/oauth-authorization-server` (RFC 8414) and runs
  the authorization-code flow through `@udibo/oauth2`'s Hono BFF. Your people
  sign in on your tenant's hosted pages; tokens live server-side, encrypted in
  this app's own database behind an HttpOnly cookie, and never reach the
  browser. Sessions survive a restart, every instance on the database honours
  the same cookie, and signing out ends the session on the server.
- **Organizations, created, run and joined in this app's own screens**
  ([`/docs/identity/organizations`](https://www.udibo.com/docs/identity/organizations))
  — it creates, renames and deletes them, invites teammates and withdraws
  invitations, shows a roster and removes people from it, and answers the
  invitation link your tenant emails, all through your tenant's own organization
  API with the signed-in person's token. See
  [Organizations, from your own screens](docs/why.md#organizations-from-your-own-screens).
- **Organization roles carrying your permissions**
  ([`/docs/identity/permissions`](https://www.udibo.com/docs/identity/permissions))
  — you register `projects:read`, `projects:write` and `projects:archive`; a
  role in one organization carries the last two, and the app's features move
  with it.
- **A protected API honoring the `permissions` claim, with `POST /api/check` for
  named projects.** The list, create, detail and archive routes demonstrate both
  styles;
  [Two ways to authorize](docs/why.md#two-ways-to-authorize-and-when-each-is-right)
  is the whole argument.
- **A webhook consumer that verifies signatures**
  ([`/docs/identity/webhooks`](https://www.udibo.com/docs/identity/webhooks)) —
  organization events arrive signed, are verified before anything is stored, and
  fill the dashboard's team-activity feed.

## Run it against your tenant

You need a Udibo Identity tenant. In the dashboard (`/identity/{tenantId}`):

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
dashboard's own **Create organization** form. Grant yourself the application
role carrying `projects:write` and `projects:archive` in **one** organization
through the tenant's organization API, using your own signed-in credential:
`POST /api/organizations/{id}/members/{userId}/roles` with the role's id from
**Access control → Roles**. See
[Organizations, from your own screens](docs/why.md#organizations-from-your-own-screens)
and the
[organization API guide](https://www.udibo.com/docs/identity/organizations) for
the request and required manager tier. The starter relays that call but has no
App access control for it yet; `docs/why.md` says why and what it waits on. The
role in one organization is what makes creating and archiving projects succeed
there and be refused in the other.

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
withdraw one of those invitations, renames the organization, and lets an owner
delete it; Activity shows organization updates once webhook deliveries arrive.
The authorization model is explained in [docs/why.md](docs/why.md).

## Deploy it

Two paths, documented. Both take their configuration from the environment and
apply migrations as a release step, before the new version serves traffic.
Register the production origin on your tenant first: its
`{APP_ORIGIN}/auth/callback` redirect URI on the application, and its
`{APP_ORIGIN}/webhooks/udibo` endpoint under **Developers → Webhooks**.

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
