// `group` puts the screen under a heading in the sidebar (screens without one come first).
// `icon` is a name from components/ui/Icon.tsx; an unknown or missing name shows a dot.
export type NavItem = { href: string; label: string; group?: string; icon?: string };

// One line per screen. This file is merged with a union driver, so only ever add whole lines.
export const NAV: NavItem[] = [
  { href: "/", label: "Activity", icon: "activity" },
  { href: "/review", label: "Review queue", icon: "check-circle" },
  { href: "/failures", label: "Failures", icon: "alert" },
  { href: "/rules", label: "Rules", icon: "filter" },
  { href: "/replies", label: "Replies", icon: "reply" },
  { href: "/assistant", label: "Assistant", icon: "zap" },
  { href: "/sandbox", label: "Sandbox inbox", icon: "flask" },
  { href: "/lab", label: "Test lab", icon: "eye" },
  { href: "/templates", label: "Rule templates", icon: "star" },
  { href: "/onboarding", label: "Guided setup", group: "Account", icon: "zap" },
  { href: "/settings", label: "Settings", group: "Account", icon: "settings" },
  { href: "/senders", label: "Senders", group: "Mail", icon: "users" },
  { href: "/insights", label: "Insights", group: "Reports", icon: "chart" },
  { href: "/usage", label: "Usage", group: "Reports", icon: "zap" },
  { href: "/digest", label: "Daily digest", group: "Reports", icon: "mail" },
  { href: "/kit", label: "UI kit", group: "Developer", icon: "grid" },
];
