import Link from "next/link";
import "./cleanup.css";

const PAGES = [
  { href: "/cleanup", label: "By sender" },
  { href: "/cleanup/conditions", label: "By condition" },
  { href: "/cleanup/new", label: "New cleanup" },
  { href: "/cleanup/saved", label: "Saved" },
  { href: "/cleanup/history", label: "History" },
] as const;

/** The pages of this feature, side by side under the page title. */
export function CleanupNav({ current }: { current?: (typeof PAGES)[number]["href"] }) {
  return (
    <nav aria-label="Clean up pages" className="ui-tablist page-tabs">
      {PAGES.map((page) => <Link key={page.href} href={page.href} className="ui-tab" aria-current={page.href === current ? "page" : undefined}>{page.label}</Link>)}
    </nav>
  );
}
