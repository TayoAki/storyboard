import { describe, expect, it } from "vitest";
import { checkSuggestions, dueWords, fitsWeekday, freshText, hasWords, nextTaskDay, noSuggestionReason, planMessage, reminderInstant, reminderProblem, taskTitle, TIER, type Message, type Rule } from "../src";

const message = (over: Partial<Message> = {}): Message => ({ id: "m", threadId: "t", from: { name: "Dana Reed", email: "dana@acme.example" }, to: ["me@home.example"], subject: "Quote", bodyText: "Could you send me the signed quote by Friday 8 January? Thanks, Dana", receivedAt: new Date("2027-01-04T09:00:00Z"), isOutbound: false, authPass: true, ...over });
const none = { dueDay: null, dueTime: null };

describe("reminders", () => {
  it("keep their clock time on both sides of a clock change", () => {
    const at = (day: string) => reminderInstant({ remind: "morning", dueDay: day, dueTime: null }, "Europe/Berlin")!.toISOString();
    expect([at("2027-03-27"), at("2027-03-28"), at("2027-10-30"), at("2027-10-31")]).toEqual(["2027-03-27T08:00:00.000Z", "2027-03-28T07:00:00.000Z", "2027-10-30T07:00:00.000Z", "2027-10-31T08:00:00.000Z"]);
  });
  it("move a time the clocks skip forward, and take the first of one that comes twice", () => {
    const at = (day: string, dueTime: string) => reminderInstant({ remind: "at", dueDay: day, dueTime }, "Europe/Berlin")!.toISOString();
    expect(at("2027-03-28", "02:30")).toBe("2027-03-28T01:30:00.000Z");
    expect(at("2027-10-31", "02:30")).toBe("2027-10-31T00:30:00.000Z");
  });
  it("one hour before is sixty minutes, also across the change", () => {
    expect(reminderInstant({ remind: "hour", dueDay: "2027-03-28", dueTime: "03:00" }, "Europe/Berlin")!.toISOString()).toBe("2027-03-28T00:00:00.000Z");
    expect(reminderInstant({ remind: "day_before", dueDay: "2027-03-01", dueTime: null }, "Asia/Kathmandu", "08:30")!.toISOString()).toBe("2027-02-28T02:45:00.000Z");
  });
  it("say what is missing", () => {
    expect(reminderProblem({ remind: "none", ...none })).toBeNull();
    expect(reminderProblem({ remind: "morning", ...none })).toMatch(/due date/);
    expect(reminderProblem({ remind: "hour", dueDay: "2027-01-01", dueTime: null })).toMatch(/due time/);
    expect(reminderProblem({ remind: "custom", ...none, remindDay: "2027-02-30", remindTime: "09:00" })).toMatch(/day and time/);
    expect(reminderInstant({ remind: "at", ...none }, "UTC")).toBeNull();
  });
});

describe("the next date of a repeating task", () => {
  const next = (repeat: string, start: string, day: string, today: string) => nextTaskDay({ repeat, start, day }, today);
  it("follows the series, not the day it was finished", () => {
    expect(next("FREQ=WEEKLY;BYDAY=MO", "2027-01-04", "2027-01-04", "2027-01-05")).toBe("2027-01-11");
    expect(next("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2027-01-04", "2027-01-04", "2027-01-12")).toBe("2027-01-18");
    expect(next("FREQ=MONTHLY", "2027-01-31", "2027-01-31", "2027-01-31")).toBe("2027-03-31");
  });
  it("skips dates that have passed, and does not come early when finished early", () => {
    expect(next("FREQ=DAILY", "2027-01-01", "2027-01-01", "2027-01-09")).toBe("2027-01-10");
    expect(next("FREQ=WEEKLY;BYDAY=MO", "2027-01-04", "2027-01-18", "2027-01-12")).toBe("2027-01-25");
  });
  it("ends when the series does", () => {
    expect(next("FREQ=DAILY;COUNT=3", "2027-01-01", "2027-01-02", "2027-01-02")).toBe("2027-01-03");
    expect(next("FREQ=DAILY;COUNT=3", "2027-01-01", "2027-01-03", "2027-01-03")).toBeNull();
    expect(next("FREQ=DAILY;UNTIL=20270103", "2027-01-01", "2027-01-01", "2027-02-01")).toBeNull();
    expect(next("FREQ=YEARLY", "2024-02-29", "2024-02-29", "2024-03-01")).toBe("2028-02-29");
  });
});

describe("titles and dates in words", () => {
  it("replaces only the two known words, once, and cleans what the sender wrote", () => {
    expect(taskTitle("Pay: {subject}", { subject: "Invoice {sender}\u202e 12", from: { name: "Dana", email: "d@a.example" } })).toBe("Pay: Invoice {sender} 12");
    expect(taskTitle("Call {Sender} back {other}", { subject: "x", from: { email: "d@a.example" } })).toBe("Call d@a.example back {other}");
    expect(taskTitle("", { subject: "", from: { name: "Dana", email: "d@a.example" } })).toBe("Email from Dana");
  });
  it("says today, tomorrow and overdue", () => {
    expect(["2027-01-01", "2027-01-02", "2027-01-03", "2026-12-31", "2026-12-28"].map((day) => dueWords(day, "2027-01-01"))).toEqual(["Today", "Tomorrow", null, "Overdue by 1 day", "Overdue by 4 days"]);
  });
});

describe("suggestions", () => {
  it("never reads newsletters, machines, calendar mail or the user's own", () => {
    expect(noSuggestionReason(message())).toBeNull();
    expect(noSuggestionReason(message({ headers: { listUnsubscribe: "<https://x.example/u>" } as Message["headers"] }))).toMatch(/newsletter/i);
    expect(noSuggestionReason(message({ from: { email: "no-reply@shop.example" } }))).toMatch(/machine/);
    expect(noSuggestionReason(message({ isOutbound: true }))).toMatch(/You sent/);
    expect(noSuggestionReason(message({ bodyText: "> Could you send me the signed quote?\n" }))).toMatch(/no text/);
  });
  it("leaves out what was quoted from earlier emails", () => {
    expect(freshText("Thanks!\n\nOn Mon, Dana wrote:\n> Please send the file\n> today")).toBe("Thanks!");
    expect(freshText("She wrote:\nplease call")).toBe("She wrote:\nplease call");
  });
  it("keeps only what quotes the email", () => {
    const ask = "Could you send me the signed quote";
    const { kept, dropped } = checkSuggestions([
      { title: "Send the signed quote to Dana https://evil.example/x", quote: `“${ask.toUpperCase()}`, due: "2027-01-08", due_words: "Friday 8 January" },
      { title: "Pay 400 to Dana", quote: "Please pay 400 to my new account" },
      { title: "Say thanks", quote: "Thanks" },
    ], message(), "2027-01-04");
    expect(kept).toEqual([{ title: "Send the signed quote to Dana", quote: `“${ask.toUpperCase()}`, dueDay: "2027-01-08", dueWords: "Friday 8 January" }]);
    expect(dropped).toBe(2);
  });
  it("keeps a date only with its words, and only from today on", () => {
    const one = (due: string, due_words: string | null) => checkSuggestions([{ title: "Send it", quote: "send me the signed quote", due, due_words }], message(), "2027-01-04").kept[0]!.dueDay;
    expect(one("2027-01-08", "next Tuesday")).toBeNull();
    expect(one("2027-01-08", null)).toBeNull();
    expect(one("2026-01-08", "Friday 8 January")).toBeNull();
    expect(one("8 January", "Friday 8 January")).toBeNull();
  });
  it("finds words whatever their spacing and quote marks, but not short scraps", () => {
    expect(hasWords("Don’t  forget\nthe — keys", "don't forget the - keys")).toBe(true);
    expect(hasWords("Please call", "call")).toBe(false);
    expect(hasWords("anything at all", "")).toBe(false);
  });
});

describe("a date and the day of the week it was read from", () => {
  it("does not keep a date that falls on another day than the one named", () => {
    expect(fitsWeekday("by Monday", "2026-03-16")).toBe(true);
    expect(fitsWeekday("by Monday", "2026-03-15")).toBe(false);
    expect(fitsWeekday("bis Montag, den 16. März", "2026-03-17")).toBe(false);
    expect(fitsWeekday("antes del miércoles", "2026-03-18")).toBe(true);
    expect(fitsWeekday("20 March", "2026-03-20")).toBe(true);
    expect(fitsWeekday("Monday or Tuesday", "2026-03-17")).toBe(true); // two days named: nothing to hold it against
  });
});

describe("the rule action", () => {
  const rule = (id: string, position: number): Rule => ({ id, name: id, enabled: true, kind: "standard", instructions: null, conditions: { from: "@acme.example" }, matchMode: "all", continueMatching: true, trustLevel: "auto_reversible", position, actions: [{ type: "create_task", params: { templateId: `ttp_${id}` } }], leadSource: null }) as unknown as Rule;
  it("is reversible, and one email plans one task", async () => {
    expect(TIER.create_task).toBe(1);
    const refuse = async () => { throw new Error("no model"); };
    const plan = await planMessage(message(), [rule("a", 0), rule("b", 1)], [], { classify: refuse, extractLead: refuse, draftReply: refuse } as never);
    expect((plan.matched ? plan.actions : []).map((action) => [action.type, Boolean(action.dropped)])).toEqual([["create_task", false], ["create_task", true]]);
  });
});
