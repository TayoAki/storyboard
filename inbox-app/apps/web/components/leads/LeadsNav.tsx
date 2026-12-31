import { SectionNav } from "@/components/ui";

const LINKS = [
  { href: "/leads", label: "Board" }, { href: "/leads/list", label: "List" }, { href: "/leads/report", label: "Report" }, { href: "/leads/sequences", label: "Sequences" }, { href: "/leads/stages", label: "Stages" }, { href: "/leads/lost", label: "Lost leads" },
] as const;
export const LeadsNav = () => <SectionNav label="Leads" links={LINKS} />;

const SEQUENCE_LINKS = [{ href: "/leads/sequences", label: "All sequences" }, { href: "/leads/sequences/waiting", label: "Waiting for you" }, { href: "/leads/sequences/upcoming", label: "Coming up" }, { href: "/leads/sequences/log", label: "What was sent" }] as const;
export const SequencesNav = ({ waiting }: { waiting?: number }) => <SectionNav label="Sequences" links={SEQUENCE_LINKS.map((link) => (link.href.endsWith("/waiting") ? { ...link, count: waiting } : link))} />;
