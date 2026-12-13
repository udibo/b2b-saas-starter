/**
 * The product's name and contact details in one place. Every visible name,
 * page title and the API's `WWW-Authenticate` realm read from here, so renaming
 * the product starts with this file; `app/components/logo.tsx`,
 * `public/favicon.svg` and the colours in `app/app.css` carry the rest
 * of its look.
 *
 * @module
 */

/** The product's name, as people see it. Headers carry {@linkcode REALM}, never this. */
export const APP_NAME = "B2B SaaS starter";

export const HEADLINE = "Your team’s projects in one place";
export const TAGLINE =
  "Plan projects, invite teammates and see what changed across your organizations.";

/** Where people write for help. */
export const SUPPORT_EMAIL = "support@example.com";

/** A page's `<title>`: the page, a middle dot, then the product, or the product alone. */
export function pageTitle(page?: string): string {
  return page ? `${page} · ${APP_NAME}` : APP_NAME;
}

/**
 * A display name reduced to printable ASCII with no quotes or backslashes:
 * accents dropped, characters with no ASCII form removed, `"API"` when nothing
 * is left. A header refuses the rest, and a challenge that cannot be written
 * turns every 401 into a 500.
 */
export function realmOf(name: string): string {
  const printable = name
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]|["\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return printable || "API";
}

/** The realm the API names in its `WWW-Authenticate` challenges. */
export const REALM: string = realmOf(APP_NAME);
