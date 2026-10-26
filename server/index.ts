/**
 * The server entry React Router builds into `build/server/index.js`: reads the
 * configuration, connects to Postgres, and serves the server app ahead of
 * React Router on `PORT`.
 *
 * @module
 */

import { createHonoServer } from "react-router-hono-server/node";

import { createServerApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect } from "./db/client.ts";
import { createLoadContext } from "./load-context.ts";
import { requestTimeoutServerOptions } from "./request-timeout.ts";

const config = readConfig(process.env);
const server = createServerApp(config, connect(config.databaseUrl));

export default await createHonoServer({
  port: config.port,
  defaultLogger: false,
  // @udibo/oauth2 0.15.0's bff.attachToken() copies the request with `new Request(c.req.raw, …)`, which only the adapter's own Request accepts.
  overrideGlobalObjects: true,
  customNodeServer: { serverOptions: requestTimeoutServerOptions() },
  configure(app) {
    app.route("/", server.app);
  },
  getLoadContext: (c) => createLoadContext(server, c),
  listeningListener: (info) => {
    process.stdout.write(`Listening on http://localhost:${info.port}\n`);
  },
});
