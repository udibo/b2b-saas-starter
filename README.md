# b2b-saas

A small, cloneable **multi-organization SaaS** on
[Juniper](https://github.com/udibo/juniper) (SSR React on Deno), signed in
against a **Udibo Identity tenant** through its real protocol surface. It is a
starting point, not a product: five features, its own Postgres, and a `data/`
directory of example rows you replace with yours.

What it assembles, and where each piece is documented:

- **Hosted sign-in through a BFF** — a confidential OAuth2 client resolves your
  tenant's endpoints from
  `{UDIBO_ISSUER}/.well-known/oauth-authorization-server` (RFC 8414) and runs
  the authorization-code flow through `@udibo/oauth2`'s Hono BFF. Your people
  sign in on your tenant's hosted pages; tokens live server-side behind an
  HttpOnly cookie and never reach the browser.
- **Organizations, created, grown and joined in this app's own screens**
  ([`/docs/identity/organizations`](https://www.udibo.com/docs/identity/organizations))
  — it creates them, invites teammates, shows a roster, and answers the
  invitation link your tenant emails, all through your tenant's own organization
  API with the signed-in person's token. See
  [Organizations, from your own screens](docs/why.md#organizations-from-your-own-screens).
- **Organization roles carrying your permissions**
  ([`/docs/identity/permissions`](https://www.udibo.com/docs/identity/permissions))
  — you register `projects:read` and `projects:archive`; a role in one
  organization carries the second one, and the app's features move with it.
- **A protected API honoring the `permissions` claim, with `POST /api/check` as
  the scope fallback.** Both styles are here on purpose, one route each;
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
2. **Access control → Permissions**: register `projects:read` and
   `projects:archive`.
3. **Access control → Roles**: create two roles — one carrying `projects:read`,
   one carrying `projects:archive`.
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
dashboard's own **Create organization** form. Then follow **one** of them to
_Roles and settings on your tenant_ and use that page's **App access** section
to grant yourself the `projects:archive` role. That grant is what makes the two
`/api/projects/:id/archive` outcomes differ, and it is the demonstration this
starter is built around — without it both calls answer the same way. It is also
the one organization job this app cannot do for you, which is why that link is
still there.

The dashboard's **Directory → Organizations** screen creates organizations and
edits their settings, but it has no App access section; that grant exists only
on the end-user organization page.

Then start a database and create the tables. `compose.yaml` runs Postgres
locally, and `DATABASE_URL` in `.env` already points at it; to use another
Postgres, set `DATABASE_URL` instead:

```bash
docker compose up -d
```

```bash
deno task db:migrate
```

And start the app:

```bash
UDIBO_ISSUER=https://<your-tenant-id>.udibo.com \
UDIBO_CLIENT_ID=<application id> \
UDIBO_CLIENT_SECRET=<client secret> \
UDIBO_WEBHOOK_SECRET=<signing secret — it already starts with whsec_> \
deno task dev    # http://localhost:8007
```

`APP_ORIGIN` and `DATABASE_URL` are set in `.env` for local development.
`APP_ORIGIN` must be the origin your redirect URI is registered under;
`DATABASE_URL` is the Postgres this app keeps its own data in — its projects and
its activity feed, never anything of your tenant's. All six values are read at
startup, so a missing one fails the boot rather than the first request that
needed it.

Click **Sign in with your Udibo Identity tenant**: you land on your tenant's
hosted sign-in page and bounce back authenticated. The dashboard shows your
`permissions` claim and active organization, the projects the claim gates, an
Archive button per project whose outcome differs by organization, and — once a
delivery arrives — the team-activity feed.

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
  -e APP_ORIGIN=https://app.example.com \
  -e UDIBO_ISSUER=https://<your-tenant-id>.udibo.com \
  -e UDIBO_CLIENT_ID=<application id> \
  -e UDIBO_CLIENT_SECRET=<client secret> \
  -e UDIBO_WEBHOOK_SECRET=<signing secret> \
  -e DATABASE_URL=<postgres url> \
  b2b-saas
```

`.dockerignore` keeps `.env` out of the image, so a value you forget to set
fails the boot rather than falling back to the development default in `.env`.

### With Deno Deploy

1. Create an app in your Deno Deploy organization and set the six values above
   in its environment. `DATABASE_URL` must be a Postgres that Deno Deploy can
   reach.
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
