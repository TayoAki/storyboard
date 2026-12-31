import { LinkButton, Row } from "@/components/ui";

const PAGES = [
  { id: "profile", href: "/drafting", label: "Writing profile" },
  { id: "replies", href: "/drafting/replies", label: "Saved replies" },
  { id: "facts", href: "/drafting/facts", label: "Facts" },
  { id: "style", href: "/drafting/style", label: "Learn my style" },
  { id: "playground", href: "/drafting/playground", label: "Try a draft" },
  { id: "history", href: "/drafting/history", label: "Recent drafts" },
] as const;

export type DraftingPage = (typeof PAGES)[number]["id"];

/** Links between the drafting screens. Server-safe. */
export function DraftingNav({ current, counts = {} }: { current: DraftingPage; counts?: Partial<Record<DraftingPage, number>> }) {
  return (
    <nav aria-label="Drafting" style={{ marginBottom: "var(--s-5)" }}>
      <Row gap={2}>
        {PAGES.map((page) => (
          <LinkButton key={page.id} href={page.href} size="sm" variant={page.id === current ? "secondary" : "ghost"} aria-current={page.id === current ? "page" : undefined}>
            {page.label}
            {counts[page.id] ? <span className="ui-muted"> {counts[page.id]}</span> : null}
          </LinkButton>
        ))}
      </Row>
    </nav>
  );
}
