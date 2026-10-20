import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { reactRouterHonoServer } from "react-router-hono-server/dev";
import { defineConfig } from "vite";

export default defineConfig({
  server: { port: Number(process.env.PORT ?? 8007), strictPort: true },
  plugins: [
    tailwindcss(),
    reactRouterHonoServer({ serverEntryPoint: "./server/index.ts" }),
    reactRouter(),
  ],
});
