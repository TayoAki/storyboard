import { offsetLabel, rangeLabel, zoneName } from "./calendar-time";
import { plainLine } from "./calendar-text";

/** The booking page's rules and the emails it causes. Pure. */

export const BOOKING_LIMITS = {
  types: 30,
  minMinutes: 5,
  maxMinutes: 480,
  maxBuffer: 240,
  /** 60 days. */
  maxNotice: 86_400,
  maxHorizonDays: 365,
  guestName: 100,
  guestNote: 1000,
  /** Days of free times one request can ask for. */
  windowDays: 42,
  /** Moves of one booking by its guest. */
  guestMoves: 5,
} as const;

/** First parts of a /book address the app uses itself. */
const RESERVED = new Set(["cancel", "reschedule", "api", "manage", "new", "admin", "settings", "book", "help", "login", "about"]);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function slugProblem(slug: unknown): string | null {
  if (typeof slug !== "string" || !SLUG.test(slug)) return "Use 1 to 40 lower-case letters, digits and hyphens, not starting or ending with a hyphen.";
  return null;
}
export function handleProblem(handle: unknown): string | null {
  const problem = slugProblem(handle);
  if (problem) return problem;
  if ((handle as string).length < 3) return "Use at least 3 characters.";
  return RESERVED.has(handle as string) ? "That address is used by the app itself. Choose another." : null;
}
/** A usable address part made from a name; empty when nothing usable is left. */
export const toSlug = (text: string): string =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

export type BookingMailKind = "confirmed" | "moved" | "cancelled";
export type BookingMailInput = {
  kind: BookingMailKind;
  typeName: string;
  hostName: string;
  start: Date;
  end: Date;
  /** Where it was before, for "moved". */
  previousStart?: Date | null;
  guestZone: string;
  hostZone: string;
  location: string;
  /** Written by the host when cancelling. */
  reason?: string | null;
  links: { cancel: string; reschedule: string } | null;
  /** The page to book again, for a cancelled booking. */
  bookAgain?: string | null;
};

const when = (start: Date, end: Date, zone: string) => `${rangeLabel(start, end, zone)} (${zoneName(zone)}, ${offsetLabel(start, zone)})`;

/**
 * The email to a guest. Whoever books chooses the address it goes to, so it
 * carries nothing they typed: no name, no note. Otherwise the page could be
 * used to send a stranger any words in the host's name.
 */
export function guestEmail(input: BookingMailInput): { subject: string; body: string } {
  const type = plainLine(input.typeName, 100);
  const host = plainLine(input.hostName, 100);
  const subject = { confirmed: `Booked: ${type} with ${host}`, moved: `New time: ${type} with ${host}`, cancelled: `Cancelled: ${type} with ${host}` }[input.kind];
  const lines = ["Hello,", "", { confirmed: `Your booking with ${host} is confirmed.`, moved: `Your booking with ${host} has a new time.`, cancelled: `Your booking with ${host} was cancelled.` }[input.kind], ""];
  lines.push(`What: ${type}`, `When: ${when(input.start, input.end, input.guestZone)}`);
  if (input.kind === "moved" && input.previousStart) lines.push(`Before: ${when(input.previousStart, new Date(input.previousStart.getTime() + (input.end.getTime() - input.start.getTime())), input.guestZone)}`);
  if (input.location && input.kind !== "cancelled") lines.push(`Where: ${plainLine(input.location, 300)}`);
  if (input.kind === "cancelled" && input.reason) lines.push(`Message from ${host}: ${plainLine(input.reason, 500)}`);
  if (input.kind !== "cancelled") {
    lines.push("");
    if (input.links) {
      if (input.kind === "moved") lines.push("Links in earlier emails about this booking no longer work. Use these:");
      lines.push(`Choose another time: ${input.links.reschedule}`, `Cancel: ${input.links.cancel}`);
    } else lines.push("To change or cancel it, reply to this email.");
  } else if (input.bookAgain) lines.push("", `Book another time: ${input.bookAgain}`);
  lines.push("", `You get this email because this address was entered on ${host}'s booking page. If that was not you, ${input.kind === "cancelled" ? "you can ignore it." : "you can cancel or ignore it."}`);
  return { subject, body: lines.join("\n") };
}

/** The note to the host, at the host's own address. The guest's note stays in the app. */
export function hostEmail(input: Omit<BookingMailInput, "links" | "bookAgain"> & { guestName: string; guestEmail: string; page: string | null }): { subject: string; body: string } {
  const type = plainLine(input.typeName, 100);
  const guest = plainLine(input.guestName, 100);
  const subject = { confirmed: `New booking: ${type}`, moved: `Booking moved: ${type}`, cancelled: `Booking cancelled: ${type}` }[input.kind];
  const lines = [{ confirmed: "Someone booked a time with you.", moved: "Your guest chose another time.", cancelled: "Your guest cancelled." }[input.kind], "", `What: ${type}`, `When: ${when(input.start, input.end, input.hostZone)}`];
  if (input.kind === "moved" && input.previousStart) lines.push(`Before: ${when(input.previousStart, new Date(input.previousStart.getTime() + (input.end.getTime() - input.start.getTime())), input.hostZone)}`);
  lines.push(`Guest, as they wrote it: ${guest} <${input.guestEmail}>`);
  if (input.page) lines.push("", `Open it in the app: ${input.page}`);
  return { subject, body: lines.join("\n") };
}

/** The text of a reply offering times. `slots` are shown in one named zone. */
export function offerText(input: { slots: readonly Date[]; minutes: number; zone: string; bookingLink?: string | null; signOff?: string | null }): string {
  const lines = ["Hello,", "", input.slots.length === 1 ? "Would this time work for you?" : "Would one of these times work for you?", ""];
  for (const slot of input.slots) lines.push(`- ${rangeLabel(slot, new Date(slot.getTime() + input.minutes * 60_000), input.zone)}`);
  lines.push("", `Times are in ${zoneName(input.zone)}${input.slots[0] ? ` (${offsetLabel(input.slots[0], input.zone)})` : ""}.`);
  if (input.bookingLink) lines.push("", `If none of them suits you, choose one here: ${input.bookingLink}`);
  lines.push("", "Best regards,");
  if (input.signOff) lines.push(plainLine(input.signOff, 100));
  return lines.join("\n");
}
