import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "b2b-saas-app",
    environment: "jsdom",
    include: ["app/**/*.test.{ts,tsx}"],
    setupFiles: ["./test/setup.ts"],
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
