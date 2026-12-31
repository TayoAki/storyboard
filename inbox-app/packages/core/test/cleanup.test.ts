import { describe, expect, it } from "vitest";
import {
  cleanupAgeBucket, cleanupCutoff, cleanupPeriod, cleanupSenderMatches, CLEANUP_STARTING_POINTS, describeCleanupAction, describeCleanupCriteria, evaluateCleanup, factsFromSummary,
  factsFromThread, growthGuard, isAutomatedMail, matchesCleanup, nextCleanupRun, parseCleanupAction, parseCleanupCriteria,
  type CleanupCondition, type CleanupCriteria, type Message,
} from "../src";
import { msg } from "./helpers";

const NOW = new Date("2026-12-31T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const criteria = (conditions: CleanupCondition[], overrides: Partial<CleanupCriteria> = {}): CleanupCriteria => ({ scope: "inbox", mode: "all", conditions, excludeStarred: true, excludeReplied: true, safetyDays: 7, ...overrides });

const received = (days: number, overrides: Partial<Message> = {}): Message =>
  msg({ receivedAt: daysAgo(days), labels: [], isRead: true, isArchived: false, isStarred: false, ...overrides });
const sent = (days: number): Message => received(days, { isOutbound: true, from: { email: "me@mycompany.com" }, to: ["sender@example.com"] });
const LIST = { headers: { listId: "news.shop.test", listUnsubscribe: { url: "https://news.shop.test/u" } } };

/**
 * A small mailbox, with what each set of criteria below must pick, written by hand.
 *                                                      A  B  C  D  E  F  G  H  I  J  K
 * A old newsletter, unread, 200 days                   bulk
 * B old newsletter, starred, 200 days                  bulk, starred
 * C newsletter from 3 days ago                         bulk, inside the safety window
 * D old newsletter with a fresh one on top (1.5 days)   bulk, newest inside the window
 * E person, 400 days, read, I replied                  replied
 * F person, 400 days, read, never answered
 * G no-reply notification, 40 days, unread, label Ops  automated
 * H old newsletter already archived, 300 days          bulk, not in the inbox
 * I only my own sent mail, 500 days                    nothing received
 * J person 100 days with an unsent draft from today    draft inside the window
 * K newsletter 90 days that a rule acted on            bulk, app acted
 */
const FIXTURE: Record<string, { messages: Message[]; drafts?: { updatedAt: Date }[]; appActed?: boolean }> = {
  A: { messages: [received(200, { ...LIST, from: { email: "news@shop.test" }, isRead: false })] },
  B: { messages: [received(200, { ...LIST, from: { email: "news@shop.test" }, isStarred: true })] },
  C: { messages: [received(3, { ...LIST, from: { email: "news@shop.test" } })] },
  D: { messages: [received(250, { ...LIST, from: { email: "deals@mail.shop.test" } }), received(1.5, { ...LIST, from: { email: "deals@mail.shop.test" } })] },
  E: { messages: [received(401, { from: { email: "dana@acme.test" } }), sent(400)] },
  F: { messages: [received(400, { from: { email: "dana@acme.test" } })] },
  G: { messages: [received(40, { from: { email: "no-reply@buildbay.test" }, isRead: false, labels: ["Ops"] })] },
  H: { messages: [received(300, { ...LIST, from: { email: "news@shop.test" }, isArchived: true })] },
  I: { messages: [sent(500)] },
  J: { messages: [received(100, { from: { email: "dana@acme.test" } })], drafts: [{ updatedAt: daysAgo(0.1) }] },
  K: { messages: [received(90, { ...LIST, from: { email: "news@shop.test" } })], appActed: true },
};

function picked(c: CleanupCriteria): string {
  return Object.entries(FIXTURE)
    .filter(([, thread]) => matchesCleanup(c, factsFromThread(thread.messages, thread.drafts, { appActed: thread.appActed ?? false }), NOW))
    .map(([name]) => name)
    .join("");
}

describe("cleanup matcher", () => {
  it("picks exactly the hand-labelled conversations", () => {
    expect(picked(criteria([{ kind: "bulk" }]))).toBe("AK");
    expect(picked(criteria([{ kind: "bulk" }], { excludeStarred: false }))).toBe("ABK");
    expect(picked(criteria([{ kind: "bulk" }], { scope: "anywhere" }))).toBe("AHK");
    expect(picked(criteria([{ kind: "older_than", amount: 12, unit: "months" }]))).toBe("F");
    expect(picked(criteria([{ kind: "older_than", amount: 12, unit: "months" }], { excludeReplied: false }))).toBe("EF");
    expect(picked(criteria([{ kind: "older_than", amount: 30, unit: "days" }]))).toBe("AFGK");
    expect(picked(criteria([{ kind: "bulk" }, { kind: "older_than", amount: 6, unit: "months" }]))).toBe("A");
    expect(picked(criteria([{ kind: "bulk" }, { kind: "from", value: "acme.test" }], { mode: "any" }))).toBe("AFK");
    expect(picked(criteria([{ kind: "from", value: "news@shop.test" }]))).toBe("AK");
    expect(picked(criteria([{ kind: "from", value: "@shop.test" }], { safetyDays: 1 }))).toBe("ACDK"); // subdomain counts; B is starred, H archived
    expect(picked(criteria([{ kind: "read", state: "unread" }]))).toBe("AG");
    expect(picked(criteria([{ kind: "read", state: "read" }]))).toBe("FK");
    expect(picked(criteria([{ kind: "label", label: "ops", has: true }]))).toBe("G");
    expect(picked(criteria([{ kind: "label", label: "Ops", has: false }, { kind: "read", state: "unread" }]))).toBe("A");
    expect(picked(criteria([{ kind: "automated" }]))).toBe("G");
    expect(picked(criteria([{ kind: "bulk" }, { kind: "untouched" }]))).toBe("A");
    expect(picked(criteria([]))).toBe("");
  });

  it("never touches anything inside the safety window, and the window cannot be zero", () => {
    // D's newest message and J's draft are inside the default window; C is 3 days old.
    expect(picked(criteria([{ kind: "older_than", amount: 1, unit: "days" }], { excludeReplied: false, excludeStarred: false }))).not.toMatch(/[CDJ]/);
    expect(picked(criteria([{ kind: "bulk" }], { safetyDays: 2 }))).toBe("ACK");
    // Zero, a negative number and nonsense all fall back to at least one day: D (1.5 days) may match, J (today) never.
    for (const safetyDays of [0, -5, Number.NaN]) {
      expect(picked(criteria([{ kind: "older_than", amount: 1, unit: "days" }], { safetyDays, excludeReplied: false, excludeStarred: false }))).not.toContain("J");
    }
    const today = factsFromThread([received(0.5, LIST)]);
    expect(evaluateCleanup(criteria([{ kind: "bulk" }], { safetyDays: 0 }), today, NOW)).toMatchObject({ match: false, why: expect.stringMatching(/last \d+ day/) });
  });

  it("says why a conversation no longer matches", () => {
    const c = criteria([{ kind: "bulk" }]);
    expect(evaluateCleanup(c, factsFromThread(FIXTURE.B!.messages), NOW).why).toBe("is starred");
    expect(evaluateCleanup(c, factsFromThread(FIXTURE.H!.messages), NOW).why).toBe("is no longer in the inbox");
    expect(evaluateCleanup(c, factsFromThread(FIXTURE.E!.messages), NOW).why).toBe("has a reply from you");
    expect(evaluateCleanup(c, factsFromThread(FIXTURE.I!.messages), NOW).why).toBe("has no received mail");
    expect(evaluateCleanup(c, factsFromThread(FIXTURE.F!.messages), NOW).why).toBe("no longer meets every condition");
  });

  it("leaves a conversation alone when the provider did not report what an exclusion needs", () => {
    const bare = msg({ receivedAt: daysAgo(200), ...LIST }); // no isStarred, isArchived, isRead, labels
    const facts = factsFromThread([bare]);
    expect(evaluateCleanup(criteria([{ kind: "bulk" }]), facts, NOW).match).toBeNull();
    expect(matchesCleanup(criteria([{ kind: "bulk" }]), facts, NOW)).toBe(false);
    expect(matchesCleanup(criteria([{ kind: "bulk" }], { scope: "anywhere", excludeStarred: false }), facts, NOW)).toBe(true);
    expect(evaluateCleanup(criteria([{ kind: "read", state: "unread" }], { scope: "anywhere", excludeStarred: false }), facts, NOW).match).toBeNull();
  });

  it("uses a list entry only to rule conversations out", () => {
    const summary = (days: number, extra: Partial<Parameters<typeof factsFromSummary>[0]> = {}) => factsFromSummary({ latestAt: daysAgo(days), unread: false, starred: false, labels: [], participants: [{ email: "News@Shop.test" }], ...extra }, "me@mycompany.com");
    const c = criteria([{ kind: "bulk" }, { kind: "older_than", amount: 30, unit: "days" }]);
    expect(evaluateCleanup(c, summary(3), NOW).match).toBe(false); // safety window
    expect(evaluateCleanup(c, summary(10), NOW).match).toBe(false); // not old enough
    expect(evaluateCleanup(c, summary(90, { starred: true }), NOW).match).toBe(false);
    expect(evaluateCleanup(c, summary(90), NOW).match).toBeNull(); // needs the whole conversation
    expect(evaluateCleanup(criteria([{ kind: "from", value: "acme.test" }]), summary(90), NOW).match).toBe(false); // nobody from there takes part
    expect(evaluateCleanup(criteria([{ kind: "from", value: "shop.test" }]), summary(90), NOW).match).toBeNull();
    expect(evaluateCleanup(criteria([{ kind: "from", value: "acme.test" }, { kind: "bulk" }], { mode: "any" }), summary(90), NOW).match).toBeNull();
  });

  it("matches senders by address or domain, never by loose substring", () => {
    expect(cleanupSenderMatches("news@shop.test", "News@Shop.test")).toBe(true);
    expect(cleanupSenderMatches("shop.test", "news@shop.test")).toBe(true);
    expect(cleanupSenderMatches("@shop.test", "news@mail.shop.test")).toBe(true);
    expect(cleanupSenderMatches("shop.test", "news@notshop.test")).toBe(false);
    expect(cleanupSenderMatches("shop.test", "news@shop.test.evil.example")).toBe(false);
    expect(cleanupSenderMatches("news@shop.test", "other@shop.test")).toBe(false);
    expect(cleanupSenderMatches("", "news@shop.test")).toBe(false);
  });

  it("recognises automatic mail by header or address", () => {
    expect(isAutomatedMail({ from: { email: "No-Reply@x.test" } })).toBe(true);
    expect(isAutomatedMail({ from: { email: "notifications+abc@x.test" } })).toBe(true);
    expect(isAutomatedMail({ from: { email: "dana@x.test" }, headers: { autoSubmitted: "auto-generated" } })).toBe(true);
    expect(isAutomatedMail({ from: { email: "dana@x.test" }, headers: { autoSubmitted: "no" } })).toBe(false);
    expect(isAutomatedMail({ from: { email: "alerta@x.test" } })).toBe(false);
  });

  it("counts months on the calendar", () => {
    expect(cleanupCutoff(new Date("2026-03-31T10:00:00Z"), 1, "months").toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(cleanupCutoff(new Date("2026-01-15T10:00:00Z"), 2, "months").toISOString()).toBe("2025-11-15T10:00:00.000Z");
    expect(cleanupCutoff(NOW, 10, "days").toISOString()).toBe("2026-12-21T12:00:00.000Z");
    expect([5, 60, 120, 300, 500, 900].map((days) => cleanupAgeBucket(daysAgo(days), NOW))).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("cleanup input", () => {
  it("refuses bad criteria in plain words and never accepts a zero safety window", () => {
    const good = { conditions: [{ kind: "bulk" }] };
    expect(parseCleanupCriteria(good)).toEqual({ ok: true, value: criteria([{ kind: "bulk" }]) });
    expect(parseCleanupCriteria({ ...good, safetyDays: 0 })).toMatchObject({ ok: false, error: expect.stringMatching(/cannot be turned off/) });
    expect(parseCleanupCriteria({ ...good, safetyDays: 1.5 }).ok).toBe(false);
    expect(parseCleanupCriteria({ ...good, safetyDays: 3 })).toMatchObject({ ok: true, value: { safetyDays: 3 } });
    expect(parseCleanupCriteria({ conditions: [] })).toMatchObject({ ok: false, error: "Add at least one condition." });
    expect(parseCleanupCriteria(null).ok).toBe(false);
    expect(parseCleanupCriteria({ conditions: [{ kind: "delete_everything" }] }).ok).toBe(false);
    expect(parseCleanupCriteria({ conditions: [{ kind: "older_than", amount: 0, unit: "days" }] }).ok).toBe(false);
    expect(parseCleanupCriteria({ conditions: [{ kind: "from", value: "not an address" }] }).ok).toBe(false);
    expect(parseCleanupCriteria({ conditions: [{ kind: "from", value: " @Shop.Test " }] })).toMatchObject({ ok: true, value: { conditions: [{ kind: "from", value: "@shop.test" }] } });
    expect(parseCleanupCriteria({ conditions: Array(9).fill({ kind: "bulk" }) }).ok).toBe(false);
  });

  it("accepts only archive, archive and label, and mark as read", () => {
    expect(parseCleanupAction({ kind: "archive" })).toEqual({ ok: true, value: { kind: "archive" } });
    expect(parseCleanupAction({ kind: "archive_label", label: " Old " })).toEqual({ ok: true, value: { kind: "archive_label", label: "Old" } });
    expect(parseCleanupAction({ kind: "archive_label" }).ok).toBe(false);
    for (const kind of ["delete", "trash", "star", "unarchive", ""]) expect(parseCleanupAction({ kind }).ok).toBe(false);
  });

  it("puts criteria and actions into a sentence", () => {
    expect(describeCleanupCriteria(criteria([{ kind: "bulk" }, { kind: "older_than", amount: 3, unit: "months" }]))).toBe(
      "Conversations in your inbox that look like newsletters or other list mail and are older than 3 months. Never starred ones, ones you replied to or anything with mail from the last 7 days.",
    );
    expect(describeCleanupCriteria(criteria([{ kind: "from", value: "shop.test" }, { kind: "read", state: "unread" }], { mode: "any", scope: "anywhere", excludeStarred: false, excludeReplied: false, safetyDays: 1 }))).toBe(
      "Conversations anywhere in your mailbox that come only from shop.test or have unread mail. Never anything with mail from the last 1 day.",
    );
    expect(describeCleanupAction({ kind: "archive_label", label: "Old" })).toBe("Archive and label “Old”");
    for (const preset of CLEANUP_STARTING_POINTS) {
      expect(parseCleanupCriteria(preset.criteria)).toEqual({ ok: true, value: preset.criteria });
      expect(parseCleanupAction(preset.action).ok).toBe(true);
    }
  });
});

describe("cleanup schedule", () => {
  it("names weeks and months", () => {
    expect(cleanupPeriod("monthly", new Date("2026-02-28T23:59:59Z"))).toBe("2026-02");
    expect(cleanupPeriod("weekly", new Date("2026-01-01T00:00:00Z"))).toBe("2026-W01"); // a Thursday
    expect(cleanupPeriod("weekly", new Date("2027-01-01T12:00:00Z"))).toBe("2026-W53"); // a Friday that belongs to the old year
    expect(cleanupPeriod("weekly", new Date("2026-12-27T23:00:00Z"))).toBe("2026-W52"); // Sunday
    expect(cleanupPeriod("weekly", new Date("2026-12-28T00:00:00Z"))).toBe("2026-W53"); // Monday
  });

  it("finds the next start strictly after a moment", () => {
    expect(nextCleanupRun("weekly", new Date("2026-12-30T10:00:00Z"))).toEqual({ period: "2027-W01", runAt: new Date("2027-01-04T06:00:00Z") });
    expect(nextCleanupRun("weekly", new Date("2026-12-28T05:59:00Z"))).toEqual({ period: "2026-W53", runAt: new Date("2026-12-28T06:00:00Z") });
    expect(nextCleanupRun("weekly", new Date("2026-12-28T06:00:00Z")).runAt).toEqual(new Date("2027-01-04T06:00:00Z"));
    expect(nextCleanupRun("monthly", new Date("2026-12-01T06:00:01Z"))).toEqual({ period: "2027-01", runAt: new Date("2027-01-01T06:00:00Z") });
    expect(nextCleanupRun("monthly", new Date("2026-12-01T05:00:00Z"))).toEqual({ period: "2026-12", runAt: new Date("2026-12-01T06:00:00Z") });
  });

  it("holds a run that would touch far more than the last one", () => {
    expect(growthGuard(null, 5000).ok).toBe(true);
    expect(growthGuard(100, 250).ok).toBe(true); // under three times
    expect(growthGuard(10, 90).ok).toBe(true); // many times more, but a small number
    expect(growthGuard(0, 99).ok).toBe(true);
    expect(growthGuard(0, 100).ok).toBe(false);
    expect(growthGuard(100, 400)).toMatchObject({ ok: false, reason: expect.stringMatching(/400 conversations.*found 100/) });
  });
});
