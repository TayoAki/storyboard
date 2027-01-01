import type { SectionLink } from "@/components/ui";

/** The screens of the meetings area, for SectionNav. */
export const MEETING_LINKS: SectionLink[] = [
  { href: "/meetings", label: "Coming up" },
  { href: "/meetings/past", label: "Past" },
  { href: "/meetings/recorded", label: "Recorded" },
  { href: "/meetings/actions", label: "Action items" },
  { href: "/meetings/decisions", label: "Decisions" },
  { href: "/meetings/notes", label: "Notes" },
  { href: "/meetings/people", label: "People" },
  { href: "/meetings/series", label: "Repeating" },
  { href: "/meetings/review", label: "Weekly review" },
  { href: "/meetings/templates", label: "Templates" },
  { href: "/meetings/settings", label: "Settings" },
];
