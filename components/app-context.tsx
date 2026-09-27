import { createContext, useContext } from "react";

export interface AppSettings {
  hasSession: boolean;
  showDevPanel: boolean;
}

export const AppContext = createContext<AppSettings>({
  hasSession: false,
  showDevPanel: false,
});
export function useAppSettings(): AppSettings {
  return useContext(AppContext);
}
