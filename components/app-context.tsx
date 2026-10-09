import { createContext, useContext } from "react";
import { type SessionState, SIGNED_OUT } from "@udibo/oauth2/client";

export interface AppSettings {
  session: SessionState;
  isDevelopment: boolean;
}

export const AppContext = createContext<AppSettings>({
  session: SIGNED_OUT,
  isDevelopment: false,
});
export function useAppSettings(): AppSettings {
  return useContext(AppContext);
}
