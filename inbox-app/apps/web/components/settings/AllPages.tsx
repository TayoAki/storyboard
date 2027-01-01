import Link from "next/link";
import { Card, Icon, type ShellNavItem } from "@/components/ui";
import { groupNav } from "@/components/ui/nav-model";
import { NAV_GROUPS } from "@/lib/nav";
import "./settings.css";

/** Every screen under its heading, also those that are not in the sidebar. */
export function AllPages({ nav }: { nav: ShellNavItem[] }) {
  return (
    <div className="all-pages">
      {groupNav(nav.filter((item) => item.group), NAV_GROUPS).map((group) => (
        <Card key={group.name} title={group.name}>
          <ul>
            {group.items.map((item) => (
              <li key={item.href}><Link href={item.href}><Icon name={item.icon ?? "dot"} size={16} />{item.label}</Link></li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
