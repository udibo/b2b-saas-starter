/**
 * The product's name and contact details, in one place. Every visible name,
 * every page title and the API's `WWW-Authenticate` realm read from here, so
 * renaming the product starts with this file; `components/logo.tsx`,
 * `public/favicon.svg` and the `@theme` block in `main.css` carry the rest of
 * its look.
 *
 * @module
 */

/**
 * The product's name, as people see it. Any character is fine here: headers
 * carry {@link REALM}, never this.
 */
export const APP_NAME = "B2B SaaS starter";

/** One line saying what the product is for. */
export const TAGLINE = "Plan and track projects with your team.";

/** Where people write for help. */
export const SUPPORT_EMAIL = "support@example.com";

/** A page's `<title>`: the page, a middle dot, then {@link APP_NAME}, or the name alone. */
export function pageTitle(page?: string): string {
  return page ? `${page} · ${APP_NAME}` : APP_NAME;
}

/**
 * The realm the API names in its `WWW-Authenticate` challenges: {@link APP_NAME}
 * reduced by {@link realmOf}. Pass this, never `APP_NAME`, to anything that
 * writes a header: a header refuses characters such as `™`, `’` or `Ł`, and a
 * challenge that cannot be written turns every 401 into a 500.
 */
export const REALM: string = realmOf(APP_NAME);

/**
 * Reduces a display name to printable ASCII with no quotes or backslashes,
 * keeping letters without their accents and dropping characters that have no
 * ASCII form, or `"API"` when nothing is left.
 */
export function realmOf(name: string): string {
  const printable = name.normalize("NFKD").replace(/[^\x20-\x7e]|["\\]/g, "")
    .replace(/\s+/g, " ").trim();
  return printable || "API";
}
