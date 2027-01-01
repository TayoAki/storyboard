import type { ReactNode } from "react";
import { HelpLink } from "@/components/help/HelpLink";
import { PageHeader, SectionNav } from "@/components/ui";

const LINKS = [
  { href: "/company", label: "Overview" },
  { href: "/company/people", label: "People" },
  { href: "/company/mailboxes", label: "Mailboxes" },
  { href: "/company/reports", label: "Reports" },
  { href: "/company/settings", label: "Settings" },
  { href: "/billing", label: "Plan and billing" },
];

/** The top of every company screen. */
export function CompanyHeader({ actions, ...props }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <>
      <PageHeader {...props} actions={<><HelpLink article="your-company" />{actions}</>} />
      <SectionNav label="Company" links={LINKS} />
    </>
  );
}
