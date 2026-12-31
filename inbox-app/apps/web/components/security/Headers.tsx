import type { ReactNode } from "react";
import { PageHeader, SectionNav } from "@/components/ui";

const SECURITY = [
  { href: "/security/account", label: "Check-up" },
  { href: "/security/account/two-step", label: "Two-step" },
  { href: "/security/account/recovery-codes", label: "Recovery codes" },
  { href: "/security/account/sign-ins", label: "Sign-ins" },
  { href: "/security/account/log", label: "What you did" },
  { href: "/security/account/apps", label: "Connections" },
  { href: "/security/account/api-keys", label: "API keys" },
  { href: "/security/account/senders", label: "Trusted and blocked" },
  { href: "/security/account/close", label: "Close" },
];
const PRIVACY = [
  { href: "/privacy-choices", label: "Overview" },
  { href: "/privacy-choices/ai", label: "What the AI has seen" },
  { href: "/privacy-choices/retention", label: "How long to keep" },
  { href: "/privacy-choices/retention/history", label: "Past removals" },
  { href: "/privacy-choices/export", label: "Your data as a file" },
];
type Props = { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode };

/** The top of every security screen: its title and the links between them. */
export function SecurityHeader(props: Props) {
  return <><PageHeader {...props} /><SectionNav label="Security" links={SECURITY} /></>;
}
export function PrivacyHeader(props: Props) {
  return <><PageHeader {...props} /><SectionNav label="Privacy choices" links={PRIVACY} /></>;
}
