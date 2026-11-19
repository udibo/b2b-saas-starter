import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtempDisposable, readdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "vitest";

const exec = promisify(execFile);

it("generates a named migration whose snapshot passes the starter formatting check", async () => {
  await using directory = await mkdtempDisposable(join(tmpdir(), "starter-migration-"));
  const cwd = directory.path;
  const root = new URL("../../", import.meta.url);
  await mkdir(join(cwd, "server/db"), { recursive: true });
  await copyFile(new URL("package.json", root), join(cwd, "package.json"));
  await copyFile(new URL("drizzle.config.ts", root), join(cwd, "drizzle.config.ts"));
  await writeFile(
    join(cwd, "server/db/schema.ts"),
    'import { pgTable, text } from "drizzle-orm/pg-core";\n' +
      'export const tasks = pgTable("tasks", { id: text().primaryKey() });\n',
  );
  await symlink(new URL("node_modules/", root), join(cwd, "node_modules"), "junction");
  await writeFile(join(cwd, "pnpm-workspace.yaml"), "verifyDepsBeforeRun: false\n");

  const pnpm = process.env.npm_execpath ?? "pnpm";
  const run = (...args: string[]) =>
    /\.[cm]?js$/.test(pnpm)
      ? exec(process.execPath, [pnpm, ...args], { cwd })
      : exec(pnpm, args, { cwd });
  await run("db:generate", "--name", "example");
  const folders = await readdir(join(cwd, "server/db/migrations"));
  expect(folders).toEqual([expect.stringMatching(/^\d+_example$/)]);
  await run("exec", "oxfmt", "--check", "server/db/migrations");
});
