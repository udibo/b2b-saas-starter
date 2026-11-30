/**
 * The permission keys this app checks, as registered in your tenant
 * (**Access control → Permissions**). The member-role picker on
 * **Settings → App access** offers only the tenant-wide roles conferring one
 * of them, so on a tenant your other products share it lists this app's roles
 * and not theirs. Add a key to {@linkcode APP_PERMISSIONS} when you start
 * checking it.
 *
 * The list shapes the picker only: who may grant a role is the tenant's
 * decision, made when the grant is sent.
 *
 * @module
 */

/** Lists projects and reads one. */
export const PROJECTS_READ = "projects:read";
/** Creates a project in the organization the credential acts in. */
export const PROJECTS_WRITE = "projects:write";
/** Archives a project, checked live with the tenant. */
export const PROJECTS_ARCHIVE = "projects:archive";

/** Every key this app checks. */
export const APP_PERMISSIONS: readonly string[] = [PROJECTS_READ, PROJECTS_WRITE, PROJECTS_ARCHIVE];
