import type { SectionLink } from "@/components/ui";

/** The screens of the tasks area, for SectionNav. */
export const TASK_LINKS: SectionLink[] = [
  { href: "/tasks", label: "Today" },
  { href: "/tasks/upcoming", label: "Upcoming" },
  { href: "/tasks/week", label: "Week plan" },
  { href: "/tasks/board", label: "Board" },
  { href: "/tasks/projects", label: "Projects" },
  { href: "/tasks/people", label: "People" },
  { href: "/tasks/suggestions", label: "Suggestions" },
  { href: "/tasks/repeating", label: "Repeating" },
  { href: "/tasks/templates", label: "Templates" },
  { href: "/tasks/search", label: "Search" },
  { href: "/tasks/done", label: "Done" },
  { href: "/tasks/settings", label: "Settings" },
];
export const taskHref = (id: string) => `/tasks/${encodeURIComponent(id)}`;
