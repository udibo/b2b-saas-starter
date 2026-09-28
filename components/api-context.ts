import { createContext, useContext } from "react";
import { callApi, send } from "@/api-client.ts";

export interface ApiClient {
  callApi: typeof callApi;
  send: typeof send;
}

/** The app API transport for this React tree; defaults to authenticated browser requests. */
export const ApiContext = createContext<ApiClient>({ callApi, send });

export function useApiClient(): ApiClient {
  return useContext(ApiContext);
}
