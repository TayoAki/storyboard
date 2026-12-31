import { describe, expect, it } from "vitest";
import {
  foldLine, guestEmail, handleProblem, hostEmail, icsRepeatText, instantAt, occurrences, offerText, parseIcs, plainAddress, plainLine, plainText, readDuration, toSlug, writeIcs, zoneFromIcs, type IcsEvent, type IcsFile,
} from "../src/index";

const file = (...events: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const read = (text: string, zone = "Europe/Madrid"): IcsFile => { const result = parseIcs(text, zone); if (!result.ok) throw new Error(result.error); return result.file; };
const base: IcsEvent = {
  uid: "a@test", title: "Plan; review, \\ “ñ”", description: "Line one\nBEGIN:VEVENT\nline three", location: "Room 4, 2nd floor", allDay: false, startsAt: instantAt("2026-03-26", "09:00", "Europe/Madrid"), endsAt: instantAt("2026-03-26", "10:00", "Europe/Madrid"),
  startDate: null, endDate: null, timezone: "Europe/Madrid", repeat: "FREQ=WEEKLY;COUNT=3", exdates: ["2026-04-02T07:00:00.000Z"], occurrenceKey: null, busy: false, tentative: true,
  attendees: [{ email: "dana@acme.test", name: 'Dana "D" Smith', organizer: false }],
};

describe("reading calendar files", () => {
  it("reads times in UTC, in a named zone, in Outlook's zone names and without a zone", () => {
    const { events, warnings } = read(file(
      ["UID:1", "SUMMARY:Utc", "DTSTART:20260326T080000Z", "DTEND:20260326T090000Z"],
      ["UID:2", "SUMMARY:Zone", "DTSTART;TZID=America/New_York:20260326T090000", "DURATION:PT45M"],
      ["UID:3", "SUMMARY:Outlook", 'DTSTART;TZID="India Standard Time":20260326T090000', "DTEND;TZID=India Standard Time:20260326T093000"],
      ["UID:4", "SUMMARY:Floating", "DTSTART:20260326T090000"],
      ["UID:5", "SUMMARY:Odd", "DTSTART;TZID=Mars/Base:20260326T090000"],
      ["UID:6", "SUMMARY:Whole day", "DTSTART;VALUE=DATE:20260326"],
    ));
    expect(events.map((event) => [event.title, event.startsAt.toISOString(), (event.endsAt.getTime() - event.startsAt.getTime()) / 60_000, event.timezone])).toEqual([
      ["Utc", "2026-03-26T08:00:00.000Z", 60, "UTC"], ["Zone", "2026-03-26T13:00:00.000Z", 45, "America/New_York"], ["Outlook", "2026-03-26T03:30:00.000Z", 30, "Asia/Kolkata"],
      ["Floating", "2026-03-26T08:00:00.000Z", 0, "Europe/Madrid"], ["Odd", "2026-03-26T08:00:00.000Z", 0, "Europe/Madrid"], ["Whole day", "2026-03-25T23:00:00.000Z", 1440, "Europe/Madrid"],
    ]);
    expect(events[5]).toMatchObject({ allDay: true, startDate: "2026-03-26", endDate: "2026-03-27" });
    expect(warnings).toHaveLength(1);
    expect(zoneFromIcs("/softwarestudio.example/20240101_1/America/Argentina/Buenos_Aires")).toBe("America/Argentina/Buenos_Aires");
    expect(zoneFromIcs("__proto__")).toBeNull();
    expect(readDuration("P1DT2H")).toBe(26 * 3_600_000);
    expect(readDuration("P")).toBeNull();
    expect(readDuration("-PT5M")).toBeNull();
  });

  it("skips what it cannot show and says why", () => {
    const { events, skipped } = read(file(
      ["UID:1", "SUMMARY:No start"], ["UID:2", "SUMMARY:Gone", "STATUS:CANCELLED", "DTSTART:20260326T080000Z"], ["UID:3", "SUMMARY:Backwards", "DTSTART:20260326T080000Z", "DTEND:20260325T080000Z"],
      ["UID:4", "SUMMARY:Too often", "DTSTART:20260326T080000Z", "RRULE:FREQ=SECONDLY"], ["UID:5", "SUMMARY:Ages", "DTSTART:20260326T080000Z", "DTEND:20990326T080000Z"], ["UID:6", "SUMMARY:Not a date", "DTSTART:20260231T080000Z"],
      ["UID:7", "SUMMARY:Fine", "DTSTART:20260326T080000Z"],
    ));
    expect(events.map((event) => event.title)).toEqual(["Fine"]);
    expect(skipped.map((entry) => entry.title)).toEqual(["No start", "Gone", "Backwards", "Too often", "Ages", "Not a date"]);
    expect(skipped.every((entry) => entry.reason.length > 10)).toBe(true);
  });

  it("refuses damaged, oversized and disguised files", () => {
    const bad = (text: string) => parseIcs(text, "UTC");
    expect(bad("<html>")).toMatchObject({ ok: false });
    expect(bad("BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VCALENDAR")).toMatchObject({ ok: false });
    expect(bad("BEGIN:VCALENDAR\nBEGIN:VEVENT")).toMatchObject({ ok: false });
    expect(bad(`BEGIN:VCALENDAR\n${"BEGIN:X\n".repeat(50)}`)).toMatchObject({ ok: false });
    expect(bad(`BEGIN:VCALENDAR\n${"x".repeat(2_100_000)}`)).toMatchObject({ ok: false });
    expect(bad(file(...Array.from({ length: 2001 }, (_, i) => [`UID:${i}`, "DTSTART:20260326T080000Z"])))).toMatchObject({ ok: false });
    expect(bad(`BEGIN:VCALENDAR\n${"\n".repeat(200_100)}END:VCALENDAR`)).toMatchObject({ ok: false });
  });

  it("stays fast on text made to be slow", () => {
    const started = performance.now();
    parseIcs(file(["UID:1", `SUMMARY:${"\\".repeat(500_000)}`, "DTSTART:20260326T080000Z"]), "UTC");
    parseIcs(file(["UID:1", `ATTENDEE;CN="${"a;".repeat(100_000)}:mailto:${"a.".repeat(100_000)}`, "DTSTART:20260326T080000Z"]), "UTC");
    parseIcs(file(...Array.from({ length: 700 }, (_, i) => [`UID:${i}`, "DTSTART:19700101T080000Z", "RRULE:FREQ=DAILY;INTERVAL=7;BYDAY=XX"])), "UTC");
    parseIcs(`BEGIN:VCALENDAR\nX:${"\n ".repeat(150_000)}\nEND:VCALENDAR`, "UTC");
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it("takes hidden and reversing characters out of text, and keeps markup as plain text", () => {
    const [event] = read(file(["UID:1", "SUMMARY:<img src=x onerror=alert(1)>\u202egnp.exe\u0007", "DESCRIPTION:one\\ntwo\u200b", "DTSTART:20260326T080000Z", "ATTENDEE;CN=Eve:mailto:not an address", "ATTENDEE:MAILTO:Eve@Shop.test"])).events;
    expect(event!.title).toBe("<img src=x onerror=alert(1)>gnp.exe");
    expect(event!.description).toBe("one\ntwo");
    expect(event!.attendees).toEqual([{ email: "eve@shop.test", name: "", organizer: false }]);
  });
});

describe("writing calendar files", () => {
  it("reads back exactly what it wrote", () => {
    const wholeDay: IcsEvent = { ...base, uid: "b@test", allDay: true, startDate: "2026-04-01", endDate: "2026-04-03", startsAt: instantAt("2026-04-01", "00:00", "Europe/Madrid"), endsAt: instantAt("2026-04-03", "00:00", "Europe/Madrid"), repeat: "FREQ=YEARLY", exdates: ["2027-04-01"] };
    const moved: IcsEvent = { ...base, repeat: null, exdates: [], timezone: "UTC", occurrenceKey: "2026-04-09T07:00:00.000Z", title: "Moved" };
    const text = writeIcs({ name: "Work, etc.", events: [base, wholeDay, moved], now: new Date("2026-01-01T00:00:00Z") });
    const back = read(text);
    expect(back.name).toBe("Work, etc.");
    expect(back.skipped).toEqual([]);
    expect(back.events[0]).toEqual({ ...base, attendees: [{ ...base.attendees[0]!, name: "Dana D Smith" }] });
    expect(back.events[1]).toEqual({ ...wholeDay, attendees: back.events[0]!.attendees });
    expect(back.events[2]).toMatchObject({ title: "Moved", occurrenceKey: "2026-04-09T07:00:00.000Z" });
    expect(icsRepeatText(back.events[0]!)).toBe("Every week, 3 times");
    expect(occurrences(back.events[0]!, new Date("2026-01-01"), new Date("2027-01-01"), "UTC")).toEqual(occurrences(base, new Date("2026-01-01"), new Date("2027-01-01"), "UTC"));
  });

  it("escapes text so it cannot add lines, folds at 75 bytes and describes the zone's changes", () => {
    const text = writeIcs({ name: "x\r\nBEGIN:VEVENT", events: [{ ...base, location: "a\r\nATTENDEE:mailto:x@y.test", title: "ñ".repeat(200), attendees: [{ email: "a@b.test", name: 'x":mailto:evil@x.test\r\nSUMMARY:no', organizer: false }] }], now: new Date("2026-01-01T00:00:00Z") });
    const lines = text.split("\r\n");
    expect(lines.filter((line) => line === "BEGIN:VEVENT")).toHaveLength(1);
    expect(lines.filter((line) => /^(ATTENDEE|SUMMARY)/.test(line))).toHaveLength(2);
    expect(Math.max(...lines.map((line) => Buffer.byteLength(line)))).toBeLessThanOrEqual(75);
    expect(text).not.toContain("\ufffd");
    expect(text).toContain("DTSTART:20260329T020000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200");
    expect(foldLine("short")).toBe("short");
  });
});

describe("text from strangers", () => {
  it("accepts one plain address and nothing else", () => {
    expect(plainAddress(" Dana@Acme.test ")).toBe("dana@acme.test");
    for (const bad of ["a@b", "a@b.test,c@d.test", "Dana <a@b.test>", "a@b.test\r\nBcc: c@d.test", "a b@c.test", "@b.test", "a@-b.test", "a..b@c.test", "a@b.test.", `${"a".repeat(65)}@b.test`, `a@${"b.".repeat(200)}test`, null, 5]) expect(plainAddress(bad), String(bad)).toBeNull();
  });
  it("cuts at a whole character", () => {
    expect(plainLine("ab😀", 3)).toBe("ab");
    expect(plainLine("  a \r\n b\u0000 ", 50)).toBe("a b");
    expect(plainText("a\r\n\r\n\r\n\r\n\r\nb", 50)).toBe("a\n\n\nb");
  });
  it("makes and checks page addresses", () => {
    expect(toSlug("Café con José — 30 min!")).toBe("cafe-con-jose-30-min");
    expect(toSlug("日本")).toBe("");
    for (const bad of ["cancel", "reschedule", "ab", "-abc", "ABC", "a/b", "..", "a".repeat(41), null]) expect(handleProblem(bad), String(bad)).toBeTruthy();
    expect(handleProblem("jo-smith")).toBeNull();
  });
});

describe("booking emails", () => {
  const mail = { kind: "confirmed" as const, typeName: "Intro call", hostName: "Jo", start: new Date("2026-03-30T07:00:00Z"), end: new Date("2026-03-30T07:30:00Z"), guestZone: "Asia/Kathmandu", hostZone: "Europe/Madrid", location: "By phone", links: { cancel: "https://app.test/book/cancel/x", reschedule: "https://app.test/book/reschedule/y" } };
  it("tells the guest the time in their zone and gives both links", () => {
    const { subject, body } = guestEmail(mail);
    expect(subject).toBe("Booked: Intro call with Jo");
    expect(body).toContain("When: Mon 30 Mar 2026, 12:45 to 13:15 (Asia/Kathmandu, UTC+05:45)");
    expect(body).toContain("https://app.test/book/cancel/x");
    expect(guestEmail({ ...mail, links: null }).body).toContain("reply to this email");
    expect(guestEmail({ ...mail, kind: "cancelled", reason: "Ill today\r\nBcc: x", bookAgain: "https://app.test/book/jo/intro" }).body).toContain("Message from Jo: Ill today Bcc: x");
    expect(guestEmail({ ...mail, kind: "moved", previousStart: new Date("2026-03-27T08:00:00Z") }).body).toContain("Before: Fri 27 Mar 2026, 13:45 to 14:15 (Asia/Kathmandu");
  });
  it("tells the host in the host's zone, with the guest's words on one line", () => {
    const { subject, body } = hostEmail({ ...mail, guestName: "Eve\nWhen: never", guestEmail: "eve@shop.test", page: null });
    expect(subject).not.toContain("Eve");
    expect(body).toContain("When: Mon 30 Mar 2026, 09:00 to 09:30 (Europe/Madrid, UTC+02:00)");
    expect(body).toContain("Guest, as they wrote it: Eve When: never <eve@shop.test>");
  });
  it("offers times in a reply", () => {
    expect(offerText({ slots: [mail.start], minutes: 30, zone: "Europe/Madrid", bookingLink: "https://app.test/book/jo", signOff: "Jo" })).toContain("- Mon 30 Mar 2026, 09:00 to 09:30\n\nTimes are in Europe/Madrid (UTC+02:00).\n\nIf none");
  });
});
