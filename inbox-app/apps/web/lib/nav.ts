import type { IconName } from "@/components/ui/Icon";
import type { BadgeKey } from "./nav-badges";

// Sidebar headings, in the order they appear. Screens without a group come first, under no heading.
// To add a heading, add one line here; a group name that is not in this list is a type error.
export const NAV_GROUPS = [
  "Mail",
  "People",
  "Calendar",
  "Team",
  "Automation",
  "Reports",
  "Account",
  "Admin",
  "Developer",
] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

// `group` puts the screen under a heading in the sidebar (screens without one come first).
// `icon` is a name from components/ui/Icon.tsx; a wrong name is a type error.
// `badge` names a counter in lib/nav-badges.ts; its number shows beside the label and in the command palette.
// `only: "dev"` hides the screen in production unless ENABLE_KIT=1; `only: "sandbox"` hides it unless the account is a sandbox account.
export type NavItem = { href: string; label: string; group?: NavGroup; icon?: IconName; badge?: BadgeKey; only?: "dev" | "sandbox" };

// One line per screen. This file is merged with a union driver, so only ever add whole lines.
export const NAV: NavItem[] = [
  { href: "/", label: "Activity", icon: "activity" },
  { href: "/review", label: "Review queue", icon: "check-circle", badge: "review" },
  { href: "/replies", label: "Replies", icon: "reply", badge: "replies" },
  { href: "/failures", label: "Failures", icon: "alert", badge: "failures" },
  { href: "/mail", label: "Mail", group: "Mail", icon: "inbox", badge: "mail" },
  { href: "/senders", label: "Senders", group: "Mail", icon: "users" },
  { href: "/categories", label: "Categories", group: "Mail", icon: "tag", badge: "categorySuggestions" },
  { href: "/cold-email", label: "Cold email", group: "Mail", icon: "shield" },
  { href: "/cleanup", label: "Clean up", group: "Mail", icon: "archive", badge: "cleanup" },
  { href: "/digest", label: "Digests", group: "Mail", icon: "mail" },
  { href: "/mail/compose", label: "Write an email", group: "Mail", icon: "edit" },
  { href: "/mail/search", label: "Search mail", group: "Mail", icon: "search" },
  { href: "/mail/settings", label: "Mail settings", group: "Mail", icon: "settings" },
  { href: "/mail/compose/outbox", label: "Outbox", group: "Mail", icon: "send", badge: "outbox" },
  { href: "/rules", label: "Rules", group: "Automation", icon: "filter" },
  { href: "/templates", label: "Rule templates", group: "Automation", icon: "star" },
  { href: "/assistant", label: "Assistant", group: "Automation", icon: "zap" },
  { href: "/lab", label: "Test lab", group: "Automation", icon: "eye" },
  { href: "/drafting", label: "Drafting", group: "Automation", icon: "edit" },
  { href: "/insights", label: "Insights", group: "Reports", icon: "chart" },
  { href: "/usage", label: "Usage", group: "Reports", icon: "key" },
  { href: "/onboarding", label: "Guided setup", group: "Account", icon: "home" },
  { href: "/settings", label: "Settings", group: "Account", icon: "settings" },
  { href: "/accounts", label: "Mailboxes", group: "Account", icon: "inbox" },
  { href: "/notifications", label: "Notifications", group: "Account", icon: "bell" },
  { href: "/channels", label: "Channels", group: "Account", icon: "link", badge: "channels" },
  { href: "/sandbox", label: "Sandbox inbox", group: "Developer", icon: "flask", only: "sandbox" },
  { href: "/kit", label: "UI kit", group: "Developer", icon: "grid", only: "dev" },
  { href: "/scheduled", label: "Scheduled", group: "Automation", icon: "clock", badge: "scheduled" },
  { href: "/learning", label: "Learning", group: "Automation", icon: "check-circle", badge: "learning" },
  { href: "/files", label: "Files", group: "Automation", icon: "upload" },
  { href: "/tools", label: "Connected tools", group: "Automation", icon: "external", badge: "tools" },
  { href: "/developers", label: "API", group: "Developer", icon: "key" },
  { href: "/team", label: "Team", group: "Team", icon: "users", badge: "mentions" },
  { href: "/evals", label: "Evaluations", group: "Developer", icon: "chart", only: "dev" },
  { href: "/people", label: "People", group: "People", icon: "user" },
  { href: "/leads", label: "Leads", group: "People", icon: "star", badge: "sequences" },
  { href: "/calendar", label: "Calendar", group: "Calendar", icon: "calendar" },
  { href: "/calendar/booking", label: "Booking", group: "Calendar", icon: "clock", badge: "bookings" },
  { href: "/meetings", label: "Meetings", group: "Calendar", icon: "users", badge: "meetingActions" },
  { href: "/reports", label: "Email reports", group: "Reports", icon: "chart" },
  { href: "/tasks", label: "Tasks", group: "Mail", icon: "check", badge: "tasks" },
  { href: "/security/account", label: "Security", group: "Account", icon: "shield" },
  { href: "/privacy-choices", label: "Privacy choices", group: "Account", icon: "eye" },
  { href: "/billing", label: "Plan and billing", group: "Account", icon: "star", badge: "billing" },
];

/** Developer-only pages (the /kit reference) are served outside production, or anywhere with ENABLE_KIT=1. Server-side only. */
export function devPagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" || env.ENABLE_KIT === "1";
}

/** The entries this visitor should see. Pure: the layout passes in what it knows. */
export function visibleNav(items: NavItem[], context: { devPages: boolean; sandboxAccount: boolean }): NavItem[] {
  return items.filter((item) => (item.only === "dev" ? context.devPages : item.only === "sandbox" ? context.sandboxAccount : true));
}
