import { Outlet } from "react-router";
import { Tabs } from "@/components/ui.tsx";
export default function Settings() {
  return (
    <>
      <Tabs
        label="Settings"
        items={[{ href: "/app/settings/members", label: "Members" }, {
          href: "/app/settings/organization",
          label: "Organization",
        }]}
      />
      <Outlet />
    </>
  );
}
