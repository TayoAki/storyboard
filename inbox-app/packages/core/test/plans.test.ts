import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GRACE_DAYS, limitLines, limitsFor, limitUses, moneyText, overAfterChange, parsePlans, planHas, plansProblem, seatQuantities, subscriptionStanding, usageLevel } from "../src";

const read = (plans: unknown) => parsePlans(JSON.stringify(plans));
const free = { name: "None", price: "-", default: true };
const paid = { name: "Paid Plan", price: "test", stripePrice: "price_x" };

describe("the configured plans", () => {
  it("are read as written, with an id from the name", () => {
    expect(parsePlans(undefined)).toEqual({ plans: [], problem: null });
    expect(read([{ ...paid, limits: { people: 3 }, includes: [" One "] }])).toEqual({ problem: null, plans: [{ id: "paid-plan", name: "Paid Plan", price: "test", includes: ["One"], stripePrice: "price_x", isDefault: false, limits: { people: 3 } }] });
  });
  it("give none at all when anything is wrong, and say what", () => {
    const wrong: [unknown, RegExp][] = [
      [{}, /list/], [[{ name: "A" }], /price/], [[{ ...paid, limits: { peple: 1 } }], /no limit called "peple"/], [[{ ...paid, limits: { people: 0 } }], /from 1/], [[{ ...paid, limits: { webhooks: 1.5 } }], /whole number/],
      [[paid, { ...paid, name: "Other" }], /same Stripe price/], [[paid, { ...paid, stripePrice: "price_y" }], /same id/], [[{ ...paid, stripePrice: "prod_x" }], /price_/], [[{ ...paid, default: "yes" }], /true or false/], [[{ name: "日本", price: "x" }], /"id"/],
    ];
    for (const [plans, why] of wrong) expect([read(plans).plans, read(plans).problem]).toEqual([[], expect.stringMatching(why)]);
    expect(parsePlans("{oops").problem).toMatch(/not JSON/);
  });
  it("can be sold only with one plan for those who do not pay, and one to buy", () => {
    expect(plansProblem(read([free, paid]).plans)).toBeNull();
    expect(plansProblem(read([paid]).plans)).toMatch(/default/);
    expect(plansProblem(read([free]).plans)).toMatch(/no plan has a stripePrice/);
    expect(plansProblem(read([{ ...paid, default: true }]).plans)).toMatch(/must not have/);
  });
});

describe("usage against limits", () => {
  it("warns from four fifths on, and only a limit that is set can be reached", () => {
    expect([usageLevel(79, 100), usageLevel(80, 100), usageLevel(99, 100), usageLevel(100, 100), usageLevel(1e9, undefined), usageLevel(0, 0)]).toEqual(["fine", "near", "near", "reached", "unlimited", "reached"]);
  });
  it("counts as too much for another plan only what is above its limit", () => {
    const used = { people: 3, mailboxes: 1, assistantPerMonth: 0, aiEmailsPerMonth: 10, apiKeys: 0, webhooks: 2, apps: 0 };
    expect(overAfterChange({ people: 3, webhooks: 1 }, used).map((use) => use.key)).toEqual(["webhooks"]);
    expect(limitUses({ people: 3 }, used)[0]).toEqual({ key: "people", used: 3, limit: 3, level: "reached" });
  });
  it("reads as sentences", () => {
    expect(limitLines({ people: 1, aiEmailsPerMonth: 1500, webhooks: 0 })).toEqual(["Up to 1 person", "Mailboxes: no limit", "Up to 1,500 emails read by the AI a month", "Answers by the assistant a month: no limit", "Connected apps: no limit", "API keys: no limit", "No webhooks"]);
  });
});

describe("a plan paid per person", () => {
  const seats = { ...paid, perPerson: true, mailboxesPerPerson: 2, extraMailboxPrice: "price_more", extraMailboxText: "$12.50 a month", trialDays: 7, features: ["voice"], limits: { aiEmailsPerMonth: 1000, apps: 3 } };
  it("is read with what comes with it, and says what is wrong", () => {
    expect(read([free, seats]).plans[1]).toMatchObject({ perPerson: true, mailboxesPerPerson: 2, extraMailboxPrice: "price_more", trialDays: 7, features: ["voice"] });
    const wrong: [unknown, RegExp][] = [
      [{ ...seats, perPerson: undefined }, /need "perPerson"/], [{ ...seats, mailboxesPerPerson: undefined }, /needs "mailboxesPerPerson"/], [{ ...seats, extraMailboxText: undefined }, /needs "extraMailboxText"/],
      [{ ...seats, features: ["voise"] }, /no feature called "voise"/], [{ ...seats, trialDays: 0 }, /from 1 to 90/], [{ ...seats, extraMailboxPrice: "price_x" }, /same Stripe price/],
    ];
    for (const [plan, why] of wrong) expect(read([plan]).problem).toMatch(why);
    expect(plansProblem(read([{ ...free, trialDays: 3 }, paid]).plans)).toMatch(/default plan is not paid for/);
  });
  it("charges for people, and for the mailboxes above those they bring", () => {
    const plan = read([seats]).plans[0]!;
    expect([[1, 1], [1, 2], [1, 4], [3, 6], [3, 8], [0, 0]].map(([people, mailboxes]) => seatQuantities(plan, { people: people!, mailboxes: mailboxes! }))).toEqual([
      { people: 1, extraMailboxes: 0 }, { people: 1, extraMailboxes: 0 }, { people: 1, extraMailboxes: 2 }, { people: 3, extraMailboxes: 0 }, { people: 3, extraMailboxes: 2 }, { people: 1, extraMailboxes: 0 }]);
    expect(seatQuantities(read([paid]).plans[0]!, { people: 9, mailboxes: 9 })).toEqual({ people: 1, extraMailboxes: 0 });
  });
  it("gives each person their share of what is used up by the month, and not of what is set up", () => {
    expect(limitsFor(read([seats]).plans[0]!, { people: 4, mailboxes: 1 })).toEqual({ aiEmailsPerMonth: 4000, apps: 3 });
    const capped = read([{ ...seats, extraMailboxPrice: undefined, extraMailboxText: undefined }]).plans[0]!;
    expect(limitsFor(capped, { people: 4, mailboxes: 1 }).mailboxes).toBe(8);
    expect(limitLines(capped.limits, capped)).toEqual(expect.arrayContaining(["2 mailboxes for each person", "Up to 1,000 emails read by the AI a month for each person", "Up to 3 connected apps"]));
    expect(limitLines({}, read([seats]).plans[0]!)).toContain("2 mailboxes for each person, then $12.50 a month for each one more");
  });
  it("has only the features it lists, and a plan that lists none has them all", () => {
    expect([planHas(read([seats]).plans[0]!, "voice"), planHas(read([seats]).plans[0]!, "recorder"), planHas(read([paid]).plans[0]!, "recorder")]).toEqual([true, false, true]);
  });
});

describe("what a subscription entitles to", () => {
  const now = new Date("2026-05-20T00:00:00Z");
  const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
  it("keeps the plan through the grace days after a failed payment, and not a moment longer", () => {
    expect(subscriptionStanding({ status: "active", pastDueSince: null }, now)).toBe("paid");
    expect(subscriptionStanding({ status: "past_due", pastDueSince: days(GRACE_DAYS - 0.01) }, now)).toBe("grace");
    expect(subscriptionStanding({ status: "past_due", pastDueSince: days(GRACE_DAYS) }, now)).toBe("ended");
  });
  it("is nothing for the rest, a status nobody knows included", () => {
    for (const status of ["canceled", "unpaid", "paused", "incomplete", "incomplete_expired", "something_new"]) expect(subscriptionStanding({ status, pastDueSince: null }, now)).toBe("ended");
  });
});

it("writes amounts the way Stripe counts them", () => {
  expect([moneyText(1234, "eur"), moneyText(-500, "usd"), moneyText(500, "jpy"), moneyText(500, "isk"), moneyText(123456789, "gbp")]).toEqual(["EUR 12.34", "-USD 5.00", "JPY 500", "ISK 5.00", "GBP 1,234,567.89"]);
});

it("the example an operator starts from can be sold as it is", () => {
  const { plans, problem } = parsePlans(readFileSync(new URL("../../../docs/plans.example.json", import.meta.url), "utf8"));
  expect([problem, plansProblem(plans), plans.length]).toEqual([null, null, 4]);
});
