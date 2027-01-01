import type { ReactNode } from "react";
import { PageHeader, SectionNav } from "@/components/ui";

const LINKS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/queue", label: "Queue" },
  { href: "/admin/dead", label: "Failed jobs" },
  { href: "/admin/workers", label: "Workers" },
  { href: "/admin/errors", label: "Errors" },
  { href: "/admin/cost", label: "AI cost" },
  { href: "/admin/people", label: "People" },
  { href: "/admin/mailboxes", label: "Mailboxes" },
  { href: "/admin/apps", label: "Apps" },
  { href: "/admin/flags", label: "Flags" },
  { href: "/admin/announcements", label: "Announcements" },
  { href: "/admin/incidents", label: "Incidents" },
  { href: "/admin/help", label: "Help votes" },
  { href: "/admin/database", label: "Database" },
  { href: "/admin/config", label: "Settings check" },
  { href: "/admin/log", label: "Log" },
];

/** The top of every admin screen. The only menu there is: the app's own never mentions these screens. */
export function AdminHeader(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <>
      <PageHeader eyebrow="Admin" {...props} />
      <SectionNav label="Admin" links={LINKS} />
    </>
  );
}
