import { describe, expect, it } from "vitest";
import { attachmentWord, checkMode, MANY_RECIPIENTS, ownText, preSendChecks, scheduleProblem, unmetChecks } from "@/components/compose/checks";
import {
  FORWARD_MARKER, MAX_QUOTED_CHARS, forwardPrefill, forwardSubject, formatSender, formatWhen, parseToParam, quoteOriginal, replyPrefill, replySubject,
  safeReturnTo, threadDomains, uniqueAddresses, type OriginalMessage,
} from "@/components/compose/prefill";

const OWNER = "me@mycompany.test";
const message = (overrides: Partial<OriginalMessage> = {}): OriginalMessage => ({
  id: "m1", threadId: "t1", from: { name: "Dana Smith", email: "dana@acme.test" }, to: [OWNER, "sam@acme.test"], cc: ["lee@partner.test"],
  subject: "Quote for spring", bodyText: "Hi,\n\nCan you send the quote?\n> earlier line\nDana", receivedAt: new Date("2026-05-03T14:05:00Z"), isOutbound: false, ...overrides,
});

describe("reply prefill", () => {
  it("replies to the sender only, on the same conversation, with the original quoted below", () => {
    const reply = replyPrefill(message(), OWNER, false);
    expect(reply).toMatchObject({ to: ["dana@acme.test"], cc: [], subject: "Re: Quote for spring", inReplyToMessageId: "m1" });
    expect(reply.body).toBe("\n\nOn 3 May 2026, 14:05 UTC, Dana Smith <dana@acme.test> wrote:\n> Hi,\n>\n> Can you send the quote?\n>> earlier line\n> Dana");
  });

  it("reply to all keeps To and Cc apart, never includes the owner, and lists nobody twice", () => {
    const reply = replyPrefill(message({ to: ["ME@mycompany.test", "sam@acme.test", "Dana@Acme.test", "sam@acme.test"], cc: ["lee@partner.test", "sam@acme.test", OWNER, "LEE@partner.test"] }), OWNER, true);
    expect(reply.to).toEqual(["dana@acme.test", "sam@acme.test"]);
    expect(reply.cc).toEqual(["lee@partner.test"]);
  });

  it("does not put the owner in To even when the owner is the only other recipient or wrote to themselves", () => {
    expect(replyPrefill(message({ to: [OWNER], cc: [] }), OWNER, true)).toMatchObject({ to: ["dana@acme.test"], cc: [] });
    expect(replyPrefill(message({ from: { email: OWNER }, to: [OWNER], cc: [] }), OWNER, true)).toMatchObject({ to: [], cc: [] });
  });

  it("replying to an email the owner sent goes to the people it was sent to", () => {
    const sent = message({ isOutbound: true, from: { email: OWNER }, to: ["dana@acme.test", "sam@acme.test"], cc: ["lee@partner.test", OWNER] });
    expect(replyPrefill(sent, OWNER, false)).toMatchObject({ to: ["dana@acme.test", "sam@acme.test"], cc: [] });
    expect(replyPrefill(sent, OWNER, true)).toMatchObject({ to: ["dana@acme.test", "sam@acme.test"], cc: ["lee@partner.test"] });
  });

  it("copes with missing and malformed fields", () => {
    const broken = message({ from: { email: "" }, to: undefined as any, cc: undefined, subject: "", bodyText: undefined as any, receivedAt: new Date("nope") });
    const reply = replyPrefill(broken, OWNER, true);
    expect(reply).toMatchObject({ to: [], cc: [], subject: "Re: (no subject)" });
    expect(reply.body).toBe("\n\nOn an unknown date, an unknown sender wrote:\n>");
    expect(replyPrefill(message({ from: { email: "Dana <dana@acme.test>" }, to: ["not an address", "a@b"] }), OWNER, true).to).toEqual([]);
  });

  it("does not stack prefixes on the subject", () => {
    expect(replySubject("Re: RE: re:  Hello")).toBe("Re: Hello");
    expect(replySubject("Fwd: Re: Hello")).toBe("Re: Hello");
    expect(replySubject("Regarding the order")).toBe("Re: Regarding the order");
    expect(forwardSubject("FW: Fwd: Hello")).toBe("Fwd: Hello");
    expect(forwardSubject(null)).toBe("Fwd: (no subject)");
  });

  it("cuts a very long original and says so", () => {
    const quoted = quoteOriginal(message({ bodyText: "x".repeat(MAX_QUOTED_CHARS + 500) }));
    expect(quoted.length).toBeLessThan(MAX_QUOTED_CHARS + 300);
    expect(quoted).toContain("> [The rest of the original message was left out because it is long.]");
  });

  it("keeps a sender name that contains line breaks on one line", () => {
    expect(formatSender({ name: "Dana\nBcc: evil@x.test", email: "dana@acme.test" })).toBe("Dana Bcc: evil@x.test <dana@acme.test>");
    expect(formatWhen(new Date("2026-01-09T03:07:00Z"))).toBe("9 Jan 2026, 03:07 UTC");
  });
});

describe("forward prefill", () => {
  it("has no recipients, starts a new conversation, and carries the headers summary and the text", () => {
    const forward = forwardPrefill(message());
    expect(forward).toMatchObject({ to: [], cc: [], subject: "Fwd: Quote for spring" });
    expect(forward.inReplyToMessageId).toBeUndefined();
    expect(forward.body).toBe(
      `\n\n${FORWARD_MARKER}\nFrom: Dana Smith <dana@acme.test>\nDate: 3 May 2026, 14:05 UTC\nSubject: Quote for spring\nTo: ${OWNER}, sam@acme.test\nCc: lee@partner.test\n\nHi,\n\nCan you send the quote?\n> earlier line\nDana`,
    );
  });

  it("leaves out header lines it has nothing for", () => {
    const forward = forwardPrefill(message({ to: [], cc: undefined, subject: "", from: { email: "dana@acme.test" } }));
    expect(forward.body).toBe(`\n\n${FORWARD_MARKER}\nFrom: dana@acme.test\nDate: 3 May 2026, 14:05 UTC\nSubject: (no subject)\n\nHi,\n\nCan you send the quote?\n> earlier line\nDana`);
  });
});

describe("addresses and links", () => {
  it("keeps valid addresses once, in order", () => {
    expect(uniqueAddresses([" A@x.test ", "a@X.test", "b@x.test", "nope", null, 5], ["b@x.test"])).toEqual(["a@x.test"]);
    expect(parseToParam("kim@client.test, bad; Ann@x.test kim@client.test")).toEqual(["kim@client.test", "ann@x.test"]);
    expect(parseToParam(undefined)).toEqual([]);
    expect(parseToParam(["a@x.test", "b@x.test"])).toEqual(["a@x.test", "b@x.test"]);
  });

  it("only returns to a path on this site", () => {
    expect(safeReturnTo("/mail?view=sent#top")).toBe("/mail?view=sent#top");
    expect(safeReturnTo("/replies")).toBe("/replies");
    for (const bad of [undefined, "", "mail", "https://evil.test/", "//evil.test", "/\\evil.test", "/..//evil.test", "javascript:alert(1)", "/api/account/delete", "/api", "/a\nb", "/" + "x".repeat(3000), 7]) {
      expect(safeReturnTo(bad)).toBe("/mail");
    }
    expect(safeReturnTo(["/replies", "https://evil.test"])).toBe("/replies");
  });

  it("collects the domains on a conversation, the owner's included", () => {
    expect(threadDomains([message(), message({ from: { email: "x@Third.test" }, to: ["bad"], cc: undefined })], OWNER)).toEqual(["acme.test", "mycompany.test", "partner.test", "third.test"]);
  });
});

describe("pre-send checks", () => {
  const base = { mode: "new" as const, to: ["dana@acme.test"], cc: [], subject: "Hello", body: "A few words." };
  const codes = (input: Parameters<typeof preSendChecks>[0]) => preSendChecks(input).map((check) => check.code);

  it("passes an ordinary email", () => {
    expect(preSendChecks(base)).toEqual([]);
  });

  it("blocks an email with nobody to send it to, or one that is too long", () => {
    expect(preSendChecks({ ...base, to: ["not-an-address"] })[0]).toMatchObject({ code: "no_recipients", severity: "block" });
    expect(preSendChecks({ ...base, body: "x".repeat(200_001) })[0]).toMatchObject({ code: "too_long", severity: "block" });
  });

  it("asks about an empty subject and an empty message", () => {
    expect(codes({ ...base, subject: "  " })).toEqual(["empty_subject"]);
    expect(codes({ ...base, body: " \n " })).toEqual(["empty_body"]);
  });

  it("treats a reply with only the quoted original as empty, and a forward with the original as written", () => {
    const reply = replyPrefill(message(), OWNER, false);
    expect(codes({ ...base, mode: "reply", body: reply.body })).toEqual(["empty_body"]);
    expect(codes({ ...base, mode: "reply", body: `Will do.${reply.body}` })).toEqual([]);
    expect(codes({ ...base, mode: "forward", body: forwardPrefill(message()).body })).toEqual([]);
    expect(ownText(`Thanks!\n> quoted\nMore${reply.body}`)).toBe("Thanks!\nMore");
  });

  it("asks when a reply adds someone from outside the conversation", () => {
    const domains = ["acme.test", "mycompany.test"];
    expect(codes({ ...base, mode: "reply", threadDomains: domains, to: ["dana@acme.test"], cc: ["boss@mycompany.test"] })).toEqual([]);
    const [check] = preSendChecks({ ...base, mode: "reply", threadDomains: domains, to: ["dana@acme.test", "x@elsewhere.test"], cc: ["y@other.test"] });
    expect(check).toMatchObject({ code: "outside_thread", severity: "confirm", title: "2 recipients are new to this conversation" });
    expect(check!.detail).toContain("x@elsewhere.test, y@other.test");
    // A new email has no conversation to be outside of.
    expect(codes({ ...base, to: ["x@elsewhere.test"] })).toEqual([]);
  });

  it("asks about many recipients", () => {
    const many = Array.from({ length: MANY_RECIPIENTS + 1 }, (_, index) => `p${index}@acme.test`);
    expect(codes({ ...base, to: many })).toEqual(["many_recipients"]);
    expect(codes({ ...base, to: many.slice(0, MANY_RECIPIENTS) })).toEqual([]);
    expect(codes({ ...base, to: many.slice(0, 6), cc: [...many.slice(6), many[0]!] })).toEqual(["many_recipients"]);
  });

  it("asks when an attachment is mentioned and there is none, and not when there is one", () => {
    const [check] = preSendChecks({ ...base, body: "Please find the report attached." });
    expect(check).toMatchObject({ code: "mentions_attachment", severity: "confirm" });
    expect(check!.detail).toContain("no file is attached");
    expect(preSendChecks({ ...base, body: "Please find the report attached.", attachments: 0 })).toHaveLength(1);
    expect(preSendChecks({ ...base, body: "Please find the report attached.", attachments: 1 })).toEqual([]);
    expect(attachmentWord("See the attachment")).toBe("attachment");
    expect(attachmentWord("I am attaching it")).toBe("attaching");
    expect(attachmentWord("An attaché case and a detached house")).toBeNull();
    // Words in the quoted original do not count.
    expect(codes({ ...base, mode: "reply", body: "Thanks.\n\nOn 3 May 2026, 14:05 UTC, Dana wrote:\n> see attached" })).toEqual([]);
  });

  it("asks when a gap was never filled in, but not about one in the quoted email", () => {
    const [check] = preSendChecks({ ...base, body: "Best,\n[Your Name]" });
    expect(check).toMatchObject({ code: "left_open", severity: "confirm" });
    expect(check!.detail).toContain("[Your Name]");
    expect(preSendChecks({ ...base, body: "Fine by me.\n\nOn 1 Jan, Dana wrote:\n> Best, [Your Name]" })).toEqual([]);
  });

  it("puts blockers first, and an acknowledgement clears only the checks it names, never a blocker", () => {
    const checks = preSendChecks({ ...base, to: [], subject: "", body: "attached" });
    expect(checks.map((check) => check.code)).toEqual(["no_recipients", "empty_subject", "mentions_attachment"]);
    expect(unmetChecks(checks, ["no_recipients", "empty_subject"]).map((check) => check.code)).toEqual(["no_recipients", "mentions_attachment"]);
    expect(unmetChecks(preSendChecks({ ...base, subject: "" }), ["empty_subject"])).toEqual([]);
  });

  it("decides reply, forward or new from the email itself", () => {
    expect(checkMode(true, "anything")).toBe("reply");
    expect(checkMode(false, `note\n${FORWARD_MARKER}\nFrom: x`)).toBe("forward");
    expect(checkMode(false, "plain")).toBe("new");
  });

  it("accepts a send-later time only between a minute and 24 hours ahead", () => {
    const now = new Date(2026, 4, 3, 12, 0).getTime();
    expect(scheduleProblem("", now)).toMatch(/Choose a date/);
    expect(scheduleProblem("2026-05-03T12:00", now)).toMatch(/at least a minute/);
    expect(scheduleProblem("2026-05-03T11:00", now)).toMatch(/at least a minute/);
    expect(scheduleProblem("2026-05-03T12:01", now)).toBeNull();
    expect(scheduleProblem("2026-05-04T12:00", now)).toBeNull();
    expect(scheduleProblem("2026-05-04T12:01", now)).toMatch(/at most 24 hours/);
  });
});
