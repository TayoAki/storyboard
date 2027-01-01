"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, DropdownMenu } from "@/components/ui";
import "./rules.css";

const TABS = [
  { href: "/rules", label: "Rules" },
  { href: "/lab", label: "Test" },
  { href: "/activity", label: "History" },
  { href: "/rules/settings", label: "Settings" },
] as const;
const MORE = [
  { href: "/templates", label: "Ready-made" },
  { href: "/rules/sets", label: "Rule sets" },
  { href: "/rules/order", label: "Order and overlap" },
  { href: "/rules/explain", label: "Explain an email" },
  { href: "/rules/fields", label: "Written by the AI" },
  { href: "/rules/deleted", label: "Deleted rules" },
] as const;

/** The tabs over the screens about rules. What is needed less often is under "More"; on one of those it carries that screen's name. */
export function RulesNav({ current }: { current: (typeof TABS)[number]["href"] | (typeof MORE)[number]["href"] }) {
  const router = useRouter();
  const other = MORE.find((page) => page.href === current);
  return (
    <nav aria-label="Rules" className="ui-tablist rules-tabs">
      {TABS.map((page) => <Link key={page.href} href={page.href} className="ui-tab" aria-current={page.href === current ? "page" : undefined}>{page.label}</Link>)}
      <span data-current={other ? "" : undefined}>
        <DropdownMenu
          label="More about rules" trigger={<Button size="sm" variant="ghost" iconEnd="chevron-down">{other?.label ?? "More"}</Button>}
          items={MORE.map((page) => ({ label: page.label, checked: page.href === current, onSelect: () => router.push(page.href) }))}
        />
      </span>
    </nav>
  );
}
