import { useOAuth2 } from "@udibo/oauth2/react";
import { Avatar, Menu, MenuLink } from "@/components/ui.tsx";

export function UserMenu() {
  const { user } = useOAuth2();
  const name = String(user?.name ?? user?.username ?? "Your account");
  return (
    <Menu
      label={
        <>
          <Avatar name={name} />
          <span className="min-w-0 truncate">{name}</span>
        </>
      }
      aria-label="Your account"
      align="start"
    >
      <MenuLink href="/app/settings/members">Team settings</MenuLink>
      <a
        href="/auth/logout"
        className="flex min-h-11 items-center rounded px-3 py-2 font-medium hover:bg-border/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        Sign out
      </a>
    </Menu>
  );
}
