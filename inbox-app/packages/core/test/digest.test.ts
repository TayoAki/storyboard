import { describe, expect, it } from "vitest";
import { addDays, buildDigest, describeWeekdays, digestGapDays, formatDay, isValidTimeZone, localDay, nextDigestRun, oneLine, zonedTimeToUtc, type DigestData, type DigestOptions } from "../src/digest";

const options: DigestOptions = {
  day: "2026-03-10",
  periodStart: new Date("2026-03-09T08:00:00Z"),
  periodEnd: new Date("2026-03-10T08:00:00Z"),
  timezone: "UTC",
  sections: ["handled", "waiting", "failed", "leads"],
};

const data: DigestData = {
  processed: 9,
  noMatch: 2,
  handled: [
    { ruleName: "Newsletters", emails: 1, actions: [{ type: "archive", count: 1 }], examples: [{ from: "news@a.test", subject: "Weekly news" }] },
    {
      ruleName: "Receipts", emails: 3,
      actions: [{ type: "archive", count: 3 }, { type: "label", count: 3 }],
      examples: [{ from: "shop@b.test", subject: "Your receipt\r\nBcc: someone@evil.test" }],
    },
  ],
  waiting: [{ from: "stranger@c.test", subject: "Quote please", ruleName: "Website leads", action: "send_lead_email", to: "lead@d.test" }],
  failed: [{ from: "x@e.test", subject: "Broken", ruleName: "Receipts", action: "archive", error: "Mailbox unavailable" }],
  deadJobs: 1,
  leads: [{ to: "ana@f.test", ruleName: "Website leads" }, { to: "ben@g.test", ruleName: "Website leads" }],
};

describe("buildDigest", () => {
  it("groups what was handled by rule, biggest first, and reports every section", () => {
    const digest = buildDigest(data, options);
    expect(digest.totals).toEqual({ processed: 9, noMatch: 2, items: 0, handled: 4, waiting: 1, failed: 2, leads: 2 });
    expect(digest.empty).toBe(false);
    expect(digest.subject).toBe("Your inbox digest for Tue 10 Mar 2026: 4 handled, 1 waiting, 2 failed, 2 leads emailed");
    expect(digest.sections.map((section) => section.id)).toEqual(["handled", "waiting", "failed", "leads"]);

    const [handled, waiting, failed, leads] = digest.sections;
    expect(handled!.summary).toBe("4 emails handled by 2 rules.");
    expect(handled!.lines).toEqual([
      "Receipts: 3 emails (3 archived, 3 labelled), e.g. “Your receipt Bcc: someone@evil.test”",
      "Newsletters: 1 email (1 archived), e.g. “Weekly news”",
    ]);
    expect(waiting!.lines).toEqual(["Email the lead (lead@d.test): “Quote please” from stranger@c.test, rule Website leads"]);
    expect(failed!.lines).toEqual([
      "Archive on “Broken” from x@e.test: Mailbox unavailable",
      "1 email could not be processed after all retries. See Activity to retry.",
    ]);
    expect(leads!.lines).toEqual(["ana@f.test (rule Website leads)", "ben@g.test (rule Website leads)"]);
  });

  it("writes plain text with every line on one line, whatever the email said", () => {
    const { text } = buildDigest(data, options);
    expect(text).toContain("Your inbox digest for Tue 10 Mar 2026");
    expect(text).toContain("Covers Mon 9 Mar 08:00 to Tue 10 Mar 08:00 (UTC).");
    expect(text).toContain("9 emails looked at; 2 matched no rule and were left alone.");
    expect(text).toContain("HANDLED FOR YOU\n4 emails handled by 2 rules.\n- Receipts: 3 emails");
    expect(text).not.toContain("\r");
    expect(text.split("\n").some((line) => line.startsWith("Bcc:"))).toBe(false);
  });

  it("is deterministic: the same data gives the same digest, whatever the row order", () => {
    const shuffled: DigestData = { ...data, handled: [...data.handled].reverse().map((rule) => ({ ...rule, actions: [...rule.actions].reverse() })) };
    expect(buildDigest(shuffled, options)).toEqual(buildDigest(data, options));
    expect(buildDigest(data, options)).toEqual(buildDigest(data, options));
  });

  it("includes only the chosen sections, in a fixed order", () => {
    const digest = buildDigest(data, { ...options, sections: ["leads", "waiting"] });
    expect(digest.sections.map((section) => section.id)).toEqual(["waiting", "leads"]);
    expect(digest.subject).toBe("Your inbox digest for Tue 10 Mar 2026: 1 waiting, 2 leads emailed");
    expect(digest.text).not.toContain("HANDLED FOR YOU");
    expect(digest.totals.handled).toBe(4); // totals are always complete
  });

  it("says so when there is nothing to report", () => {
    const nothing: DigestData = { processed: 0, noMatch: 0, handled: [], waiting: [], failed: [], deadJobs: 0, leads: [] };
    const digest = buildDigest(nothing, options);
    expect(digest.empty).toBe(true);
    expect(digest.subject).toBe("Your inbox digest for Tue 10 Mar 2026: nothing to report");
    expect(digest.sections.map((section) => section.summary)).toEqual(["Nothing was handled automatically.", "Nothing is waiting for you.", "Nothing failed.", "No leads were emailed."]);
    expect(digest.text).toContain("0 emails looked at.");
    // Something in a section that is switched off does not make the digest non-empty.
    expect(buildDigest(data, { ...options, sections: ["handled"] }).empty).toBe(false);
    expect(buildDigest({ ...nothing, leads: data.leads }, { ...options, sections: ["handled"] }).empty).toBe(true);
  });

  it("caps long sections and counts the rest", () => {
    const many: DigestData = { ...data, leads: Array.from({ length: 14 }, (_, index) => ({ to: `lead${index}@x.test`, ruleName: null })) };
    const leads = buildDigest(many, options).sections.find((section) => section.id === "leads")!;
    expect(leads.lines).toHaveLength(10);
    expect(leads.more).toBe(4);
    expect(leads.summary).toBe("14 leads emailed.");
    expect(buildDigest(many, options).text).toContain("- and 4 more");
  });

  it("lists emails saved for the digest under the rule that sent them, and is then not empty", () => {
    const saved: DigestData = {
      processed: 3, noMatch: 0, handled: [], waiting: [], failed: [], deadJobs: 0, leads: [],
      items: [{ ruleName: "Offers", from: "a@shop.test", subject: "Sale" }, { ruleName: "News", from: "b@paper.test", subject: "Monday\r\nBcc: x@evil.test" }, { ruleName: "News", from: "b@paper.test", subject: "" }],
    };
    const digest = buildDigest(saved, { ...options, title: "Reading\nlist", sections: ["items"], maxItems: 1 });
    expect(digest.empty).toBe(false);
    expect(digest.subject).toBe("Reading list for Tue 10 Mar 2026: 3 to read");
    expect(digest.sections[0]!.groups).toEqual([
      { title: "News (2)", lines: ["“Monday Bcc: x@evil.test” from b@paper.test"], more: 1 },
      { title: "Offers (1)", lines: ["“Sale” from a@shop.test"], more: 0 },
    ]);
    expect(digest.text).toContain("News (2)\n- “Monday");
    expect(digest.text).toContain("- and 1 more, listed in the app under Digest");
  });

  it("counts an email two rules handled once in the total", () => {
    expect(buildDigest({ ...data, handledEmails: 3 }, options).totals.handled).toBe(3);
  });

  it("shortens long untrusted text", () => {
    expect(oneLine("a".repeat(200), 20)).toHaveLength(20);
    expect(oneLine("  two\n\tlines\u2028here ")).toBe("two lines here");
  });
});

describe("digest timing", () => {
  it("finds the local date and converts wall-clock time, including across a clock change", () => {
    expect(localDay(new Date("2026-03-10T03:30:00Z"), "America/New_York")).toBe("2026-03-09");
    expect(localDay(new Date("2026-03-10T03:30:00Z"), "Asia/Tokyo")).toBe("2026-03-10");
    expect(zonedTimeToUtc("2026-01-15", "08:00", "America/New_York").toISOString()).toBe("2026-01-15T13:00:00.000Z");
    expect(zonedTimeToUtc("2026-07-15", "08:00", "America/New_York").toISOString()).toBe("2026-07-15T12:00:00.000Z");
    // 8 March 2026: clocks go forward at 02:00 in New York.
    expect(zonedTimeToUtc("2026-03-08", "08:00", "America/New_York").toISOString()).toBe("2026-03-08T12:00:00.000Z");
    expect(zonedTimeToUtc("2026-03-10", "18:30", "Asia/Kolkata").toISOString()).toBe("2026-03-10T13:00:00.000Z");
  });

  it("schedules today when the time is still ahead, otherwise tomorrow", () => {
    const now = new Date("2026-03-10T07:00:00Z");
    expect(nextDigestRun(now, "08:00", "UTC")).toEqual({ day: "2026-03-10", runAt: new Date("2026-03-10T08:00:00Z") });
    expect(nextDigestRun(now, "07:00", "UTC")).toEqual({ day: "2026-03-11", runAt: new Date("2026-03-11T07:00:00Z") });
    expect(nextDigestRun(now, "06:00", "UTC")).toEqual({ day: "2026-03-11", runAt: new Date("2026-03-11T06:00:00Z") });
    // 07:00 UTC is 16:00 in Tokyo: 08:00 has passed there.
    expect(nextDigestRun(now, "08:00", "Asia/Tokyo")).toEqual({ day: "2026-03-11", runAt: new Date("2026-03-10T23:00:00Z") });
  });

  it("keeps to the chosen days of the week", () => {
    const tuesday = new Date("2026-03-10T07:00:00Z");
    expect(nextDigestRun(tuesday, "08:00", "UTC", [2]).day).toBe("2026-03-10");
    expect(nextDigestRun(tuesday, "06:00", "UTC", [2]).day).toBe("2026-03-17"); // today's time has passed: next week
    expect(nextDigestRun(tuesday, "08:00", "UTC", [1, 5]).day).toBe("2026-03-13");
    expect(() => nextDigestRun(tuesday, "08:00", "UTC", [])).toThrow("day of the week");
    expect(digestGapDays("2026-03-10", [0, 1, 2, 3, 4, 5, 6])).toBe(1);
    expect(digestGapDays("2026-03-10", [2])).toBe(7);
    expect(digestGapDays("2026-03-09", [1, 2, 3, 4, 5])).toBe(3); // Monday looks back to Friday
    expect([describeWeekdays([0, 1, 2, 3, 4, 5, 6]), describeWeekdays([1, 2, 3, 4, 5]), describeWeekdays([4, 1]), describeWeekdays([0])]).toEqual(["Every day", "Monday to Friday", "Mon and Thu", "Every Sunday"]);
  });

  it("handles dates and zone names", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(formatDay("2026-12-31")).toBe("Thu 31 Dec 2026");
    expect(isValidTimeZone("Europe/Paris")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
  });
});
