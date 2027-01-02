import type { IconName } from "@/components/ui/Icon";
import type { BadgeKey } from "./nav-badges";

// Sidebar headings, in the order they appear. Screens without a group come first, under no heading.
// To add a heading, add one line here; a group name that is not in this list is a type error.
export const NAV_GROUPS = [
  "Manage",
  "Clean up",
  "Tools",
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
/** The headings that are always open in the sidebar. The screens under "Tools" wait behind a button of that name. */
export const MAIN_GROUPS = ["Manage", "Clean up"] as const satisfies readonly NavGroup[];

// The sidebar has two sides. The Mail side is components/mail/MailSidebar.tsx; this list is the Assistant side.
// Screens under a heading of MAIN_GROUPS are always there, and about eight more are behind "Tools". Keep both short: a new screen
// starts as `sub: true`, found through search and the "All pages" tab of Settings, where it is listed under its heading.
// `pinned: true` puts a screen at the bottom of the sidebar.
// `sub: true` is for a screen that another one leads to: it is left out of the sidebar unless it is open or something there needs a look.
// `icon` is a name from components/ui/Icon.tsx; a wrong name is a type error.
// `badge` names a counter in lib/nav-badges.ts; its number shows beside the label and in the command palette.
// `only: "dev"` hides the screen in production unless ENABLE_KIT=1; `only: "sandbox"` hides it unless the account is a sandbox account.
export type NavItem = { href: string; label: string; group?: NavGroup; icon?: IconName; badge?: BadgeKey; only?: "dev" | "sandbox"; sub?: true; pinned?: true; under?: string };

// One line per screen. This file is merged with a union driver, so only ever add whole lines.
export const NAV: NavItem[] = [
  { href: "/", label: "Today", group: "Manage", icon: "home" },
  { href: "/assistant", label: "Chat", group: "Manage", icon: "chat" },
  { href: "/apps", label: "Apps", group: "Manage", icon: "external", badge: "tools" },
  { href: "/rules", label: "Rules", group: "Manage", icon: "zap" },
  { href: "/review", label: "Review queue", group: "Manage", icon: "check-circle", badge: "review" },
  { href: "/replies", label: "Replies", group: "Manage", icon: "reply", badge: "replies" },
  { href: "/channels", label: "Channels", group: "Manage", icon: "link", badge: "channels" },
  { href: "/projects", label: "Projects", group: "Manage", icon: "grid", badge: "projects" },
  { href: "/attachments", label: "Attachments", group: "Manage", icon: "upload", badge: "attachments" },
  { href: "/senders", label: "Bulk unsubscribe", group: "Clean up", icon: "mail" },
  { href: "/cleanup", label: "Bulk archive", group: "Clean up", icon: "archive", badge: "cleanup" },
  { href: "/insights", label: "Analytics", group: "Clean up", icon: "chart" },
  { href: "/calendar", label: "Calendar", group: "Tools", icon: "calendar" },
  { href: "/meetings", label: "Meetings", group: "Tools", icon: "users", badge: "meetingActions" },
  { href: "/tasks", label: "Tasks", group: "Tools", icon: "check", badge: "tasks" },
  { href: "/people", label: "People", group: "Tools", icon: "user" },
  { href: "/leads", label: "Leads", group: "Tools", icon: "star", badge: "sequences" },
  { href: "/files", label: "Files", group: "Tools", icon: "upload" },
  { href: "/drafting", label: "Drafting", group: "Tools", icon: "edit" },
  { href: "/tools", label: "Connected tools", group: "Tools", icon: "external", sub: true, under: "/apps" },
  { href: "/settings", label: "Settings", icon: "settings", pinned: true },
  { href: "/mail", label: "Inbox", group: "Mail", icon: "inbox", badge: "mail", sub: true },
  { href: "/activity", label: "Activity", group: "Automation", icon: "activity", sub: true, under: "/rules" },
  { href: "/failures", label: "Failures", group: "Automation", icon: "alert", badge: "failures", sub: true },
  { href: "/categories", label: "Categories", group: "Mail", icon: "tag", badge: "categorySuggestions", sub: true },
  { href: "/cold-email", label: "Cold email", group: "Mail", icon: "shield", sub: true },
  { href: "/digest", label: "Digests", group: "Mail", icon: "mail", sub: true },
  { href: "/mail/compose", label: "Write an email", group: "Mail", icon: "edit", sub: true },
  { href: "/mail/search", label: "Search mail", group: "Mail", icon: "search", sub: true },
  { href: "/mail/settings", label: "Mail settings", group: "Mail", icon: "settings", sub: true },
  { href: "/mail/compose/outbox", label: "Outbox", group: "Mail", icon: "send", badge: "outbox", sub: true },
  { href: "/templates", label: "Rule templates", group: "Automation", icon: "star", sub: true, under: "/rules" },
  { href: "/lab", label: "Test rules", group: "Automation", icon: "eye", sub: true, under: "/rules" },
  { href: "/usage", label: "Usage", group: "Reports", icon: "key", sub: true },
  { href: "/onboarding", label: "Guided setup", group: "Account", icon: "home", sub: true },
  { href: "/accounts", label: "Mailboxes", group: "Account", icon: "inbox", sub: true },
  { href: "/notifications", label: "Notifications", group: "Account", icon: "bell", sub: true },
  { href: "/phone", label: "On your phone", group: "Account", icon: "phone", sub: true },
  { href: "/sandbox", label: "Sandbox inbox", group: "Developer", icon: "flask", only: "sandbox", sub: true },
  { href: "/kit", label: "UI kit", group: "Developer", icon: "grid", only: "dev", sub: true },
  { href: "/scheduled", label: "Scheduled", group: "Automation", icon: "clock", badge: "scheduled", sub: true },
  { href: "/learning", label: "Learning", group: "Automation", icon: "check-circle", badge: "learning", sub: true },
  { href: "/developers", label: "API", group: "Developer", icon: "key", sub: true },
  { href: "/team", label: "Team", group: "Team", icon: "users", badge: "mentions", sub: true },
  { href: "/evals", label: "Evaluations", group: "Developer", icon: "chart", only: "dev", sub: true },
  { href: "/calendar/booking", label: "Booking", group: "Calendar", icon: "clock", badge: "bookings", sub: true },
  { href: "/reports", label: "Email reports", group: "Reports", icon: "chart", sub: true },
  { href: "/security/account", label: "Security", group: "Account", icon: "shield", sub: true },
  { href: "/privacy-choices", label: "Privacy choices", group: "Account", icon: "eye", sub: true },
  { href: "/company", label: "Company", group: "Account", icon: "users", sub: true },
  { href: "/billing", label: "Plan and billing", group: "Account", icon: "star", badge: "billing", sub: true },
];

/** Developer-only pages (the /kit reference) are served outside production, or anywhere with ENABLE_KIT=1. Server-side only. */
export function devPagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" || env.ENABLE_KIT === "1";
}

/** The entries this visitor should see. Pure: the layout passes in what it knows. */
export function visibleNav(items: NavItem[], context: { devPages: boolean; sandboxAccount: boolean }): NavItem[] {
  return items.filter((item) => (item.only === "dev" ? context.devPages : item.only === "sandbox" ? context.sandboxAccount : true));
}
