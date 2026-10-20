import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "b2b-saas-server",
    environment: "node",
    include: ["server/**/*.test.ts"],
    globalSetup: ["./test/database.ts"],
    unstubEnvs: true,
    unstubGlobals: true,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
