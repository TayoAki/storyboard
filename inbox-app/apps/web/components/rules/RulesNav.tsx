import { LinkButton, Row } from "@/components/ui";

const PAGES = [
  { href: "/rules", label: "All rules" },
  { href: "/templates", label: "Ready-made" },
  { href: "/lab", label: "Test" },
  { href: "/rules/sets", label: "Rule sets" },
  { href: "/rules/order", label: "Order and overlap" },
  { href: "/rules/explain", label: "Explain an email" },
  { href: "/rules/fields", label: "Written by the AI" },
  { href: "/rules/deleted", label: "Deleted rules" },
] as const;

/** Links between the screens about rules. */
export function RulesNav({ current }: { current: (typeof PAGES)[number]["href"] }) {
  return (
    <nav aria-label="Rules" style={{ marginBottom: "var(--s-4)" }}>
      <Row gap={2}>
        {PAGES.map((page) => (
          <LinkButton key={page.href} href={page.href} size="sm" variant={page.href === current ? "secondary" : "ghost"} aria-current={page.href === current ? "page" : undefined}>
            {page.label}
          </LinkButton>
        ))}
      </Row>
    </nav>
  );
}
