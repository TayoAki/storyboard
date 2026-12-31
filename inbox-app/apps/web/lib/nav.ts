export type NavItem = { href: string; label: string };

// One line per screen. This file is merged with a union driver, so only ever add whole lines.
export const NAV: NavItem[] = [
  { href: "/", label: "Activity" },
  { href: "/review", label: "Review queue" },
  { href: "/rules", label: "Rules" },
  { href: "/sandbox", label: "Sandbox inbox" },
];
