import { LinkButton, Row } from "@/components/ui";

const PAGES = [
  { href: "/cleanup", label: "Overview" },
  { href: "/cleanup/new", label: "New cleanup" },
  { href: "/cleanup/saved", label: "Saved" },
  { href: "/cleanup/history", label: "History" },
] as const;

/** The pages of this feature, side by side under the page title. */
export function CleanupNav({ current }: { current?: (typeof PAGES)[number]["href"] }) {
  return (
    <nav aria-label="Clean up pages" style={{ marginBottom: "var(--s-5)" }}>
      <Row gap={2}>
        {PAGES.map((page) => (
          <LinkButton key={page.href} size="sm" href={page.href} variant={page.href === current ? "secondary" : "ghost"} aria-current={page.href === current ? "page" : undefined}>
            {page.label}
          </LinkButton>
        ))}
      </Row>
    </nav>
  );
}
