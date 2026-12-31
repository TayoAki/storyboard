import { describe, expect, it } from "vitest";
import {
  asksToStop, cleanFieldValue, cleanName, cleanPeopleFilter, companyDomain, companyNameFromDomain, decideStep, describePeopleFilter, describeWait, doNotContactKeys, findDuplicates, guardCell, guessMapping, nextSendTime, parseCsv, readBounce,
  readDoNotContact, renderStep, stepProblems, toCsv, windowOpens, type SendWindow, type StepFacts,
} from "../src";

describe("CSV", () => {
  it("reads quotes, line breaks in cells, other separators and a byte-order mark", () => {
    expect(parseCsv('\uFEFFEmail,Name\r\na@b.test,"Reed, ""Dana"""\r\n\r\nc@d.test,"two\nlines"\r\n')).toEqual({ ok: true, header: ["Email", "Name"], rows: [["a@b.test", 'Reed, "Dana"'], ["c@d.test", "two\nlines"]], lines: [2, 4] });
    expect(parseCsv("Email;Name\na@b.test;Ann")).toMatchObject({ rows: [["a@b.test", "Ann"]] });
    expect(parseCsv("Email\tName\na@b.test\tAnn, Bo")).toMatchObject({ rows: [["a@b.test", "Ann, Bo"]] });
    expect(parseCsv("Email,Name\na@b.test")).toMatchObject({ rows: [["a@b.test", ""]] });
  });
  it.each([["", "empty"], ["Email", "no rows"], ['Email\n"open', "never closed"], ["a\u0000b", "not a text file"], [`Email\n${"x\n".repeat(5001)}`, "more than 5,000 rows"], [`Email\n${"y".repeat(5001)}`, "5,000 characters"]])("refuses %j", (text, why) => {
    expect(parseCsv(text)).toMatchObject({ ok: false, error: expect.stringContaining(why) });
  });
  it("makes formulas harmless on the way out, and takes that back on the way in", () => {
    const nasty = ["=HYPERLINK(\"https://x.test\")", "+44 1632 960001", "-1+1", "@SUM(A1)", "\t=1", "  =cmd|' /C calc'!A0", "\u00a0=1", "\uff1d1+1", "|x"];
    for (const value of nasty) expect(guardCell(value)).toBe(`'${value}`);
    for (const value of ["Dana", "a=b", "O'Neil", "'quoted", ""]) expect(guardCell(value)).toBe(value);
    const file = toCsv(["Name", "Count"], [["=1+1", -5], ['say "hi", ok', 2], [null, 0]]);
    expect(file).toBe("\uFEFFName,Count\r\n'=1+1,-5\r\n\"say \"\"hi\"\", ok\",2\r\n,0\r\n");
    expect(parseCsv(file)).toMatchObject({ rows: [["=1+1", "-5"], ['say "hi", ok', "2"], ["", "0"]] });
  });
  it("guesses columns, each target once", () => {
    expect(guessMapping(["E-mail address", "First Name", "Surname", "Organisation", "Prefers", "Email", "???"], [{ id: "f1", name: "prefers" }])).toEqual(["email", "first_name", "last_name", "company", "field:f1", "", ""]);
  });
});

describe("names, companies and fields", () => {
  it("keeps names to one harmless line", () => {
    expect(cleanName("  Dana\n<b>Reed</b> ")).toBe("Dana bReed/b");
    expect(cleanName("\u202eevil")).toBe("evil");
    expect(cleanName("---")).toBeNull();
    expect(cleanName('"Dana Reed"')).toBe("Dana Reed");
  });
  it("makes no company of a public mail service", () => {
    expect(["a@gmail.com", "a@yahoo.co.uk", "a@acme.test", "a@localhost"].map(companyDomain)).toEqual([null, null, "acme.test", null]);
    expect(["harbor-lights.co.uk", "acme.com", "mail.acme.com"].map(companyNameFromDomain)).toEqual(["Harbor Lights", "Acme", "Acme"]);
  });
  it("checks a value against its field", () => {
    const field = (type: any, options: string[] = []) => ({ name: "F", type, options });
    expect(cleanFieldValue(field("number"), "1,250.5")).toEqual({ ok: true, value: "1250.5" });
    expect(cleanFieldValue(field("number"), "lots").ok).toBe(false);
    expect(cleanFieldValue(field("date"), "2027-02-30").ok).toBe(false);
    expect(cleanFieldValue(field("choice", ["Phone"]), "phone")).toEqual({ ok: true, value: "Phone" });
    expect(cleanFieldValue(field("yes_no"), false)).toEqual({ ok: true, value: "no" });
    expect(cleanFieldValue(field("text"), "  ")).toEqual({ ok: true, value: null });
  });
  it("cleans filters from anywhere, and says them in words", () => {
    expect(cleanPeopleFilter({ q: " x ", tags: "t1,t2", owes: "me", quietDays: "30", minEmails: -2, field: { id: "f", op: "is", value: "" }, lead: "open", extra: 1 })).toEqual({ q: "x", tags: ["t1", "t2"], quietDays: 30, lead: "open" });
    expect(cleanPeopleFilter(null)).toEqual({});
    expect(describePeopleFilter({ tags: ["t1"], quietDays: 1 }, { tags: { t1: "Supplier" } })).toBe("People tagged Supplier, not in touch for 1 day");
  });
  it("suggests duplicates by name and by address, and leaves out what the user settled", () => {
    const p = (id: string, name: string | null, email: string, companyId: string | null = null) => ({ id, name, emails: [email], companyId });
    const people = [p("a", "Dana Reed", "dana@acme.test", "c"), p("b", "reed, dana", "dana.reed@acme.test", "c"), p("c", "Lee", "lee.marsh@x.test"), p("d", null, "leemarsh@y.test"), p("e", "Info", "info@x.test"), p("f", "Info", "info@y.test")];
    expect(findDuplicates(people).map((pair) => [pair.a, pair.b, pair.sure])).toEqual([["a", "b", true], ["c", "d", false]]);
    expect(findDuplicates(people, new Set(["a|b"]))).toHaveLength(1);
  });
});

describe("reading answers", () => {
  it.each(["stop", "STOP.", "“Stop”", "Please stop", "Hi, please unsubscribe me", "Unsubscribe", "Remove me from your list", "Don't contact me again", "Please do not email me any more", "stop emailing me", "No more emails please", "Leave me alone", "Take us off this list", "Opt out", "Bitte keine weiteren Mails", "Merci de ne me contactez plus"])("%j asks to stop", (text) => expect(asksToStop(text)).toBe(true));
  it.each(["Yes, please send me the prices", "Can you stop by on Friday?", "Don't send me the big one, the small one is fine", "I'll take me and my team through it", "We stopped using it", "Not interested, thanks", "Contact me on Monday", "It never stops raining here", ""])("%j does not", (text) => expect(asksToStop(text)).toBe(false));

  const mail = (from: string, subject: string, bodyText: string) => ({ from: { email: from }, subject, bodyText });
  it("tells a returned email from a late one and from anything else", () => {
    expect(readBounce(mail("MAILER-DAEMON@x.test", "Undelivered Mail Returned to Sender", "<Dana@acme.test>: 550 5.1.1 User unknown"))).toEqual({ permanent: true, addresses: ["dana@acme.test"] });
    expect(readBounce(mail("mailer-daemon@x.test", "Delivery Status Notification (Delay)", "dana@acme.test: temporary failure 4.4.1, will retry"))).toMatchObject({ permanent: false });
    expect(readBounce(mail("dana@acme.test", "Undeliverable", "550 5.1.1"))).toBeNull();
  });
  it("reads the do-not-contact list, and what covers an address", () => {
    expect([" Dana@Acme.test ", "@acme.test", "acme.test", "acme", "a b@c.test", "https://acme.test"].map(readDoNotContact)).toEqual([{ kind: "address", value: "dana@acme.test" }, { kind: "domain", value: "acme.test" }, { kind: "domain", value: "acme.test" }, null, null, null]);
    expect(doNotContactKeys("Dana+shop@eu.acme.co.uk")).toEqual(["dana+shop@eu.acme.co.uk", "dana@eu.acme.co.uk", "eu.acme.co.uk", "acme.co.uk", "co.uk"]);
  });
});

describe("when a step may go", () => {
  const window: SendWindow = { days: [1, 2, 3, 4, 5], from: "09:00", until: "17:00", quiet: { on: false, start: "22:00", end: "07:00" }, timezone: "Europe/London" };
  const next = (now: string, extra: Partial<SendWindow> = {}) => nextSendTime(new Date(now), { ...window, ...extra }).toISOString();
  it("now, later today, or on the next day that is allowed", () => {
    expect(next("2026-12-30T12:00:00Z")).toBe("2026-12-30T12:00:00.000Z");
    expect(next("2026-12-30T05:00:00Z")).toBe("2026-12-30T09:00:00.000Z");
    expect(next("2027-01-01T17:00:00Z")).toBe("2027-01-04T09:00:00.000Z"); // Friday evening to Monday
  });
  it("in the account's time zone, across a clock change", () => {
    expect(next("2027-03-26T18:00:00Z")).toBe("2027-03-29T08:00:00.000Z"); // summer time began on Sunday
  });
  it("after quiet hours, which may cut into the window or cover it", () => {
    const quiet = { on: true, start: "20:00", end: "10:30" };
    expect(next("2026-12-30T09:15:00Z", { quiet })).toBe("2026-12-30T10:30:00.000Z");
    expect(windowOpens({ ...window, quiet })).toBe(true);
    expect(windowOpens({ ...window, quiet: { on: true, start: "17:00", end: "17:00" } })).toBe(true);
    expect(windowOpens({ ...window, quiet: { on: true, start: "08:00", end: "18:00" } })).toBe(false);
    expect(windowOpens({ ...window, quiet: { on: true, start: "17:00", end: "16:59" } })).toBe(true);
    expect(windowOpens({ ...window, quiet: { on: true, start: "09:00", end: "08:00" } })).toBe(false);
  });
});

describe("send or draft", () => {
  const facts: StepFacts = {
    sequence: { autoSend: true, dailyCap: 5 }, step: { mode: "send" }, email: "dana@acme.test", lead: { trusted: true, trustedEmail: "Dana@acme.test" },
    rule: { enabled: true, kind: "lead_source", trustLevel: "auto_all", leadSource: { trustedSenders: [], template: { subject: "", body: "" }, dailyCap: 20 } }, sentBySequence: 4, sentByAll: 19,
  };
  it("sends only when everything is right", () => {
    expect(decideStep(facts).mode).toBe("send");
    expect(decideStep({ ...facts, sentBySequence: 5 }).mode).toBe("later");
    expect(decideStep({ ...facts, sentByAll: 20 }).mode).toBe("later");
    for (const change of [{ step: { mode: "draft" } }, { sequence: { autoSend: false, dailyCap: 5 } }, { lead: null }, { lead: { trusted: false, trustedEmail: null } }, { email: "other@acme.test" }, { rule: null }, { rule: { ...facts.rule!, enabled: false } }, { rule: { ...facts.rule!, trustLevel: "auto_reversible" } }, { rule: { ...facts.rule!, leadSource: { ...facts.rule!.leadSource!, dailyCap: 0 } } }] as Partial<StepFacts>[])
      expect(decideStep({ ...facts, ...change }).mode).toBe("draft");
  });
  it("fills in names other people wrote without letting them write the email", () => {
    const text = renderStep({ subject: "Hi {{first_name}}", body: "About {{company}}" }, { email: "x@y.test", name: "Dana\nBcc: all@x.test", company: "Acme https://evil.test <b>" }, { closingLine: "Say stop." });
    expect(text).toEqual({ subject: "Hi Dana", body: "About Acme b\n\nSay stop.", continues: false });
    expect(renderStep({ subject: "", body: "x" }, { email: "x@y.test" }, { threadSubject: "Re: Hello" })).toMatchObject({ subject: "Re: Hello", continues: true });
  });
  it("finds what is wrong with the steps", () => {
    const step = { waitHours: 24, mode: "draft" as const, subject: "Hello", body: "Text" };
    expect(stepProblems([step, { ...step, subject: "" }])).toEqual({});
    expect(stepProblems([])).toHaveProperty("steps");
    expect(Object.keys(stepProblems([{ ...step, subject: "" }, { ...step, waitHours: 3, body: "Hi {{ price }}" }, { ...step, body: "{{first_name" }]))).toEqual(["steps.0.subject", "steps.1.wait", "steps.1.body", "steps.2.body"]);
    expect([0, 24, 52].map(describeWait)).toEqual(["at once", "1 day", "2 days and 4 hours"]);
  });
});
