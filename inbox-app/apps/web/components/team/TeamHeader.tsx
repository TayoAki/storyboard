import type { ReactNode } from "react";
import { PageHeader, SectionNav } from "@/components/ui";

const LINKS = [
  { href: "/team", label: "People" },
  { href: "/team/mine", label: "For you" },
  { href: "/team/conversations", label: "Conversations" },
  { href: "/team/workload", label: "Workload" },
  { href: "/team/approvals", label: "Approvals" },
  { href: "/team/rules", label: "Shared rules" },
  { href: "/team/access", label: "Access" },
  { href: "/team/activity", label: "Activity" },
  { href: "/team/settings", label: "Settings" },
];

/** The top of every team screen: its title and the links between them. */
export function TeamHeader(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <>
      <PageHeader {...props} />
      <SectionNav label="Team" links={LINKS} />
    </>
  );
}
