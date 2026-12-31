import Link from "next/link";
import "./scheduled.css";

const VIEWS = [
  { id: "waiting", href: "/scheduled", label: "Waiting" },
  { id: "calendar", href: "/scheduled/calendar", label: "Calendar" },
  { id: "history", href: "/scheduled/history", label: "History" },
] as const;

/** The three views of scheduled actions. Each is a page of its own, so these are links. */
export function ScheduledTabs({ current }: { current: (typeof VIEWS)[number]["id"] }) {
  return (
    <nav className="sch-views" aria-label="Scheduled actions">
      {VIEWS.map((view) => (
        <Link key={view.id} href={view.href} aria-current={view.id === current ? "page" : undefined}>
          {view.label}
        </Link>
      ))}
    </nav>
  );
}
