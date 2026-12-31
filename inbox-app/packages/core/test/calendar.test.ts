import { describe, expect, it } from "vitest";
import { calendarKind, calendarMatches, evaluateRule, parseMessageHeaders } from "../src";
import { msg, rule } from "./helpers";

const withType = (value: string, subject = "Lunch", bodyText = "") => msg({ subject, bodyText, headers: parseMessageHeaders([{ name: "Content-Type", value: 'multipart/mixed; boundary="x"' }, { name: "Content-Type", value }]) });
const ics = (method: string, sequence: number | null = 0, newline = "\r\n") =>
  ["You have been invited.", "", "BEGIN:VCALENDAR", "VERSION:2.0", `METHOD:${method}`, "BEGIN:VEVENT", "UID:1@x.test", ...(sequence === null ? [] : [`SEQUENCE:${sequence}`]), "END:VEVENT", "END:VCALENDAR"].join(newline);

describe("calendar mail", () => {
  it("reads the method from any part's Content-Type, not only the first", () => {
    expect(calendarKind(withType("text/calendar; charset=UTF-8; method=REQUEST"))).toBe("invite");
    expect(calendarKind(withType('TEXT/CALENDAR; method="CANCEL"'))).toBe("cancellation");
    expect(calendarKind(withType("text/calendar; method=REPLY"))).toBe("reply");
    expect(calendarKind(withType("text/calendar; method=COUNTER"))).toBe("reply");
    expect(calendarKind(withType("text/calendar; method=PUBLISH"))).toBe("other");
    expect(calendarKind(withType("text/calendar"))).toBe("other");
    expect(calendarKind(withType("text/html"))).toBeNull();
  });

  it("tells an update from a new invitation by the sequence number, or by the subject once the marks are there", () => {
    expect(calendarKind(msg({ bodyText: ics("REQUEST", 0) }))).toBe("invite");
    expect(calendarKind(msg({ bodyText: ics("REQUEST", 2, "\n") }))).toBe("update");
    expect(calendarKind(withType("text/calendar; method=REQUEST", "Lunch", ics("REQUEST", 3)))).toBe("update");
    expect(calendarKind(withType("text/calendar; method=REQUEST", "Updated invitation: Lunch"))).toBe("update");
  });

  it("knows the marks calendar servers put on the email itself", () => {
    const from = (headers: Record<string, string>, subject: string) => calendarKind(msg({ subject, headers: parseMessageHeaders(headers) }));
    expect(from({ "Message-ID": "<calendar-1a2b-3c@google.com>" }, "Invitation: Lunch @ Tue")).toBe("invite");
    expect(from({ Sender: "Google Calendar <calendar-notification@google.com>" }, "Declined: Lunch")).toBe("reply");
    expect(from({ "Content-Class": "urn:content-classes:calendarmessage" }, "Canceled: Lunch")).toBe("cancellation");
    expect(from({ Sender: "Google Calendar <calendar-notification@google.com>" }, "Notification: Lunch")).toBe("other");
    expect(from({ Sender: "x <calendar-notification@google.com.evil.test>" }, "Invitation: Lunch")).toBeNull();
  });

  it("is never convinced by words alone, or by quoted calendar data", () => {
    expect(calendarKind(msg({ subject: "Invitation: win a prize", bodyText: "text/calendar method=REQUEST" }))).toBeNull();
    expect(calendarKind(msg({ bodyText: ics("REQUEST").split("\r\n").map((line) => `> ${line}`).join("\n") }))).toBeNull();
    expect(calendarKind(msg({ bodyText: "BEGIN:VCALENDAR\nhello" }))).toBeNull();
  });

  it("is a rule condition that combines with the others and needs no model", () => {
    const invite = msg({ bodyText: ics("REQUEST") });
    expect(evaluateRule(rule({ conditions: { calendar: "invite, update" } }), invite)).toBe("match");
    expect(evaluateRule(rule({ conditions: { calendar: "cancellation" } }), invite)).toBe("no");
    expect(evaluateRule(rule({ conditions: { calendar: "invite", from: "@else.test" } }), invite)).toBe("no");
    expect(calendarMatches("any", withType("text/calendar; method=PUBLISH"))).toBe(true);
    expect(calendarMatches("any", msg())).toBe(false);
  });
});
