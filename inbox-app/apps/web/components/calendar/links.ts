import type { SectionLink } from "@/components/ui";

/** The screens of the calendar area and of the booking area, for SectionNav. */
export const CALENDAR_LINKS: SectionLink[] = [
  { href: "/calendar", label: "Calendar" },
  { href: "/calendar/find-time", label: "Find a time" },
  { href: "/calendar/search", label: "Search" },
  { href: "/calendar/calendars", label: "Calendars" },
  { href: "/calendar/import", label: "Import" },
  { href: "/calendar/connections", label: "Connections" },
  { href: "/calendar/hours", label: "Working hours" },
  { href: "/calendar/settings", label: "Settings" },
];
/** The four ways to look at it. */
export const VIEWS = [
  { href: "/calendar/day", label: "Day" },
  { href: "/calendar", label: "Week" },
  { href: "/calendar/month", label: "Month" },
  { href: "/calendar/agenda", label: "Agenda" },
];
export const BOOKING_LINKS: SectionLink[] = [
  { href: "/calendar/booking", label: "Booking types" },
  { href: "/calendar/booking/bookings", label: "Bookings" },
  { href: "/calendar/booking/page", label: "Public page" },
  { href: "/calendar/hours", label: "Working hours" },
];

/** What a colour number is called, for the picker and for screen readers. */
export const COLOR_NAMES = ["Green", "Purple", "Orange", "Blue", "Amber", "Grey"] as const;
