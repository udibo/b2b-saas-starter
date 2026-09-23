/**
 * Build configuration. The default Juniper builder bundles the browser code;
 * this adds one entry point — `main.css` — and runs Tailwind over it, which is
 * the whole of this starter's styling pipeline.
 *
 * @module
 */

import * as path from "@std/path";
import { Builder } from "@udibo/juniper/build";
import { postCSSPlugin } from "@udibo/esbuild-plugin-postcss";
import tailwindcss from "@tailwindcss/postcss";

const projectRoot = path.dirname(path.fromFileUrl(import.meta.url));

export const builder: Builder = new Builder({
  projectRoot,
  configPath: "./deno.json",
  watchPaths: ["./components", "./routes", "./main.css"],
  plugins: [postCSSPlugin({ plugins: [tailwindcss()] })],
  entryPoints: ["./main.css"],
});

if (import.meta.main) {
  await builder.build();
  await builder.dispose();
}
