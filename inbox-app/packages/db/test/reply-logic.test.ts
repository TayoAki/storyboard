import type { Plan, Rule } from "@app/core";
import { describe, expect, it } from "vitest";
import {
  AUTO_REPLY_REASON, automatedSenderReason, bulkHandledReason, closesConversation, daysWaiting, isAutomatedAddress, isNeverTracked, isOverdue, isSnoozed,
  normalizeNeverTrackEntry, ownText, transition, type ReplyVerdict, type TrackerSnapshot,
} from "../src/reply-logic";

const t0 = new Date("2026-03-02T09:00:00Z");
const t1 = new Date("2026-03-03T09:00:00Z");
const t2 = new Date("2026-03-05T09:00:00Z");
const yes: ReplyVerdict = { expectsReply: true, reason: "Asks for a quote", urgency: "high" };
const no: ReplyVerdict = { expectsReply: false, reason: "Just says thanks", urgency: "low" };
const snap = (state: TrackerSnapshot["state"], since = t0, closedReason: TrackerSnapshot["closedReason"] = null): TrackerSnapshot => ({ state, since, closedReason });

describe("automated senders", () => {
  it.each(["no-reply@shop.test", "noreply@x.test", "do_not_reply@bank.test", "donotreply+abc@x.test", "mailer-daemon@mx.test", "notifications@forms.example", "newsletter@brand.test", "bounce-123@mail.test", "billing-noreply@x.test", "updates@app.test"])(
    "treats %s as automated", (email) => expect(isAutomatedAddress(email)).toBe(true),
  );
  it.each(["dana@acme.test", "newsome@x.test", "alerting.person@x.test", "billing@shop.test", "support@x.test", "info@x.test", "norely@x.test"])(
    "treats %s as a person", (email) => expect(isAutomatedAddress(email)).toBe(false),
  );
  it("spots list mail by its footer", () => {
    expect(automatedSenderReason({ from: { email: "maria@brand.test" }, bodyText: "Big sale!\n\nUnsubscribe at any time." })).toBe("Mailing-list email");
    expect(automatedSenderReason({ from: { email: "maria@brand.test" }, bodyText: "Can you send the contract?" })).toBeNull();
  });
});

describe("automated mail by its headers", () => {
  const person = { from: { email: "dana@acme.test" }, bodyText: "Can you send the contract?" };
  it("an Auto-Submitted or auto_reply header marks an automatic reply", () => {
    expect(automatedSenderReason({ ...person, headers: { autoSubmitted: "auto-replied" } })).toBe(AUTO_REPLY_REASON);
    expect(automatedSenderReason({ ...person, headers: { autoSubmitted: "auto-generated" } })).toBe(AUTO_REPLY_REASON);
    expect(automatedSenderReason({ ...person, headers: { precedence: "auto_reply" } })).toBe(AUTO_REPLY_REASON);
  });
  it("Auto-Submitted: no is a person", () => {
    expect(automatedSenderReason({ ...person, headers: { autoSubmitted: "no" } })).toBeNull();
  });
  it("List-Id, List-Unsubscribe or a bulk Precedence marks list mail", () => {
    expect(automatedSenderReason({ ...person, headers: { listId: "News <news.brand.test>" } })).toBe("Mailing-list email");
    expect(automatedSenderReason({ ...person, headers: { precedence: "bulk" } })).toBe("Mailing-list email");
    expect(automatedSenderReason({ ...person, headers: { precedence: "list" } })).toBe("Mailing-list email");
    expect(automatedSenderReason({ ...person, headers: { listUnsubscribe: { url: "https://brand.test/u" } } })).toBe("Mailing-list email");
  });
  it("no headers at all changes nothing", () => {
    expect(automatedSenderReason({ ...person, headers: undefined })).toBeNull();
    expect(automatedSenderReason({ ...person, headers: {} })).toBeNull();
  });
});

describe("bulk mail handled by rules", () => {
  const rule = (kind: Rule["kind"]): Rule => ({ id: "r", name: "Newsletters", enabled: true, kind, conditions: {}, matchMode: "all", trustLevel: "auto_reversible", actions: [], position: 0 });
  const plan = (kind: Rule["kind"], types: string[]): Plan =>
    ({ matched: true, rule: rule(kind), source: "static", reason: "", confidence: 1, actions: types.map((type) => ({ type, params: {}, generated: false })) }) as Plan;
  it("skips mail a rule archived, and lead notifications", () => {
    expect(bulkHandledReason(plan("standard", ["label", "archive"]))).toContain("Archived by the rule");
    expect(bulkHandledReason(plan("lead_source", ["label"]))).toContain("lead notification");
  });
  it("does not skip mail a rule only labelled, unmatched mail or outbound mail", () => {
    expect(bulkHandledReason(plan("standard", ["label", "star"]))).toBeNull();
    expect(bulkHandledReason({ matched: false, reason: "none" })).toBeNull();
    expect(bulkHandledReason(null)).toBeNull();
  });
});

describe("never-track list", () => {
  it("matches addresses and @domain suffixes, ignoring case", () => {
    expect(isNeverTracked("Sam@Vendor.test", ["sam@vendor.test"])).toBe(true);
    expect(isNeverTracked("anyone@vendor.test", ["@vendor.test"])).toBe(true);
    expect(isNeverTracked("sam@othervendor.test", ["@vendor.test"])).toBe(false);
    expect(isNeverTracked("sam@vendor.test", [])).toBe(false);
  });
  it("normalises entries and rejects junk", () => {
    expect(normalizeNeverTrackEntry(" Sam@Vendor.Test ")).toBe("sam@vendor.test");
    expect(normalizeNeverTrackEntry("@vendor.test")).toBe("@vendor.test");
    expect(normalizeNeverTrackEntry("vendor")).toBeNull();
    expect(normalizeNeverTrackEntry("sam@")).toBeNull();
  });
});

describe("messages that close a conversation", () => {
  it.each(["Thanks!", "Thank you so much, Dana.", "Got it, thanks.", "Perfect, thanks", "All set on our side. No need to reply.", "Sounds good.", "Received, thanks\n\n> Here is the file you asked for?"])(
    "closes: %s", (body) => expect(closesConversation(body)).toBe(true),
  );
  it.each(["Thanks! Could you also send the invoice?", "Thanks, please send it by Friday.", "Here is the proposal we discussed.", "Got it. When can you start?", "Thanks, let me know what you think.", ""])(
    "stays open: %s", (body) => expect(closesConversation(body)).toBe(false),
  );
  it("ignores quoted history and signatures", () => {
    expect(ownText("Thanks!\n\nOn Mon, 2 Mar 2026 at 09:00, Dana <dana@acme.test> wrote:\n> Can you confirm?")).toBe("Thanks!");
    expect(ownText("Will do.\n-- \nSam\nCEO?")).toBe("Will do.");
  });
});

describe("state transitions", () => {
  it("inbound that expects a reply starts needs_reply with the model's reason and urgency", () => {
    expect(transition(null, { kind: "inbound_judged", at: t0, verdict: yes }).next).toMatchObject({ state: "needs_reply", since: t0, reason: "Asks for a quote", urgency: "high" });
  });
  it("inbound that expects nothing is not tracked", () => {
    expect(transition(null, { kind: "inbound_judged", at: t0, verdict: no }).next).toBeNull();
    expect(transition(null, { kind: "inbound_skipped", at: t0, reason: "bulk" }).next).toBeNull();
  });
  it("a second question keeps the original waiting time", () => {
    expect(transition(snap("needs_reply"), { kind: "inbound_judged", at: t1, verdict: yes }).next).toMatchObject({ state: "needs_reply", since: t0 });
  });
  it("the user's reply clears needs_reply and starts waiting", () => {
    expect(transition(snap("needs_reply"), { kind: "outbound", at: t1, closes: false }).next).toMatchObject({ state: "waiting", closedReason: null, since: t1, clearSnooze: true });
  });
  it("an email the user starts is waiting from the first message", () => {
    expect(transition(null, { kind: "outbound", at: t0, closes: false }).next).toMatchObject({ state: "waiting", since: t0 });
  });
  it("a second nudge keeps the original waiting time and any snooze", () => {
    expect(transition(snap("waiting"), { kind: "outbound", at: t1, closes: false }).next).toMatchObject({ state: "waiting", since: t0, clearSnooze: false });
  });
  it("a closing message from the user ends the thread instead of waiting", () => {
    expect(transition(snap("needs_reply"), { kind: "outbound", at: t1, closes: true }).next).toMatchObject({ state: "closed", closedReason: "conversation_closed" });
    expect(transition(null, { kind: "outbound", at: t1, closes: true }).next).toBeNull();
  });
  it("their answer clears waiting; if it asks something new the thread needs a reply", () => {
    expect(transition(snap("waiting"), { kind: "inbound_judged", at: t2, verdict: no }).next).toMatchObject({ state: "closed", closedReason: "answered" });
    expect(transition(snap("waiting"), { kind: "inbound_judged", at: t2, verdict: yes }).next).toMatchObject({ state: "needs_reply", since: t2 });
    expect(transition(snap("waiting"), { kind: "inbound_skipped", at: t2, reason: "Sent from an automated address" }).next).toMatchObject({ state: "closed", closedReason: "answered" });
  });
  it("an automatic reply does not end a wait; any other automated message still does", () => {
    expect(transition(snap("waiting"), { kind: "inbound_skipped", at: t2, reason: "Automatic reply", autoReply: true }).next).toBeNull();
    expect(transition(snap("waiting"), { kind: "inbound_skipped", at: t2, reason: "Mailing-list email", autoReply: false }).next).toMatchObject({ state: "closed", closedReason: "answered" });
    // It still settles a thread that was only waiting to be classified, and never starts one.
    expect(transition(snap("unclassified"), { kind: "inbound_skipped", at: t2, reason: "Automatic reply", autoReply: true }).next).toMatchObject({ state: "closed", closedReason: "no_reply_expected" });
    expect(transition(null, { kind: "inbound_skipped", at: t2, reason: "Automatic reply", autoReply: true }).next).toBeNull();
  });
  it("an automated message does not clear something the user still owes", () => {
    expect(transition(snap("needs_reply"), { kind: "inbound_skipped", at: t1, reason: "bulk" }).next).toBeNull();
  });
  it("a failed model call records the thread as unclassified, and clears waiting", () => {
    expect(transition(null, { kind: "inbound_unjudged", at: t0 }).next).toMatchObject({ state: "unclassified", since: t0 });
    expect(transition(snap("waiting"), { kind: "inbound_unjudged", at: t1 }).next).toMatchObject({ state: "unclassified", since: t1 });
    expect(transition(snap("needs_reply"), { kind: "inbound_unjudged", at: t1 }).next).toMatchObject({ state: "needs_reply", since: t0 });
  });
  it("a retry settles an unclassified thread either way", () => {
    expect(transition(snap("unclassified"), { kind: "inbound_judged", at: t0, verdict: yes }).next).toMatchObject({ state: "needs_reply" });
    expect(transition(snap("unclassified"), { kind: "inbound_judged", at: t0, verdict: no }).next).toMatchObject({ state: "closed", closedReason: "no_reply_expected" });
  });
  it("the user can close an open thread once", () => {
    expect(transition(snap("needs_reply"), { kind: "user_done" }).next).toMatchObject({ state: "closed", closedReason: "done" });
    expect(transition(snap("waiting"), { kind: "user_not_needed" }).next).toMatchObject({ state: "closed", closedReason: "not_needed" });
    expect(transition(snap("closed", t0, "done"), { kind: "user_done" }).next).toBeNull();
  });
  it("new mail reopens a thread the user closed", () => {
    expect(transition(snap("closed", t0, "done"), { kind: "inbound_judged", at: t2, verdict: yes }).next).toMatchObject({ state: "needs_reply", since: t2 });
    expect(transition(snap("closed", t0, "not_needed"), { kind: "outbound", at: t2, closes: false }).next).toMatchObject({ state: "waiting", since: t2 });
  });
});

describe("time helpers", () => {
  it("counts whole days and overdue from the setting", () => {
    expect(daysWaiting(t0, t2)).toBe(3);
    expect(daysWaiting(t0, new Date(t0.getTime() + 3_600_000))).toBe(0);
    expect(isOverdue(t0, t2, 3)).toBe(true);
    expect(isOverdue(t0, t1, 3)).toBe(false);
  });
  it("a snooze ends by itself when its time passes", () => {
    expect(isSnoozed(t1, t0)).toBe(true);
    expect(isSnoozed(t1, t2)).toBe(false);
    expect(isSnoozed(null, t0)).toBe(false);
  });
});
