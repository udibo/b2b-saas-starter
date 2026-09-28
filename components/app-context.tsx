import { createContext, useContext } from "react";

export interface AppSettings {
  hasSession: boolean;
  isDevelopment: boolean;
}

export const AppContext = createContext<AppSettings>({
  hasSession: false,
  isDevelopment: false,
});
export function useAppSettings(): AppSettings {
  return useContext(AppContext);
}
