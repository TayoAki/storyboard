import { SectionNav } from "@/components/ui";

const LINKS = [
  { href: "/apps", label: "Apps" },
  { href: "/tools", label: "Overview" },
  { href: "/tools/approvals", label: "Waiting" },
  { href: "/tools/connections", label: "Connections" },
  { href: "/tools/steps", label: "Steps" },
  { href: "/tools/calls", label: "Calls" },
  { href: "/tools/webhooks", label: "Webhooks" },
  { href: "/tools/server", label: "Use from other AI tools" },
  { href: "/tools/recipes", label: "Recipes" },
] as const;

/** The screens of this area. `waiting`: calls that need an answer. */
export const ToolsNav = ({ waiting }: { waiting?: number }) => <SectionNav label="Connected tools" links={LINKS.map((link) => (link.href === "/tools/approvals" && waiting ? { ...link, count: waiting } : link))} />;
