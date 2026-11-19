import { createContext } from "react-router";

import type { PageSession } from "../server/app.ts";

/** What the server knows about a page request before React Router runs it. */
export interface RequestContext {
  /** Who is signed in, for display only: no token, no permissions. */
  session: PageSession;
  /** The request carries a session cookie that no longer opens a session. */
  sessionEnded: boolean;
  /** Calls this app's own API in-process, as the browser would. */
  api: (request: Request) => Promise<Response>;
  /** `Set-Cookie` lines the API answered with, copied onto the document response. */
  setCookies: string[];
  /** The `Retry-After` the API last answered a 429 with, copied onto a 429 document response. */
  retryAfter?: string;
}

/** Provided by `server/load-context.ts` for every page request. */
export const requestContext = createContext<RequestContext>();
