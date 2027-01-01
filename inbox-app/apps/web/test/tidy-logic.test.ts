import { describe, expect, it } from "vitest";
import { grouped, left } from "@/components/cleanup/groups";
import { axis } from "@/components/insights/DurationBars";
import { binned, grouping, mailPeriod, speedChange } from "@/components/insights/mail";
import { isSuggested, listed, LISTING, periodFrom, sorted, type ListedSender } from "@/components/senders/filters";

const sender = (email: string, more: Partial<ListedSender> = {}): ListedSender => ({
  id: email, email, name: null, status: "new", blocked: false, unsubscribeHost: null, suggestion: null, category: null, lastSeenAt: new Date(0), emails: 1, read: 0, readKnown: 0, ...more,
}) as ListedSender;
const emails = (list: ListedSender[]) => list.map((item) => item.email);

describe("bulk unsubscribe", () => {
  const list = [
    sender("a@x.test", { unsubscribeHost: "x.test", emails: 10, read: 1, readKnown: 10 }),
    sender("b@x.test", { emails: 5, read: 5, readKnown: 5, name: "Bea" }),
    sender("c@x.test", { status: "kept", emails: 7 }),
    sender("d@x.test", { status: "unsubscribed", emails: 3 }),
    sender("e@x.test", { blocked: true, emails: 2 }),
  ];
  it("filters by what was decided", () => {
    expect(emails(listed(list, LISTING))).toEqual(["a@x.test", "b@x.test"]);
    expect(emails(listed(list, { ...LISTING, onlyWithLink: true }))).toEqual(["a@x.test"]);
    expect(emails(listed(list, { ...LISTING, show: "all" }))).toHaveLength(5);
    expect(emails(listed(list, { ...LISTING, show: "kept" }))).toEqual(["c@x.test"]);
    expect(emails(listed(list, { ...LISTING, show: "unsubscribed" }))).toEqual(["d@x.test"]);
    expect(emails(listed(list, { ...LISTING, show: "blocked" }))).toEqual(["e@x.test"]);
    expect(emails(listed(list, { ...LISTING, query: " BEA " }))).toEqual(["b@x.test"]);
  });
  it("suggests only undecided senders who are hardly read", () => {
    expect(emails(list.filter(isSuggested))).toEqual(["a@x.test"]);
    expect(isSuggested(sender("n@x.test", { emails: 2, read: 0, readKnown: 2 }))).toBe(false);
    const suggestion = { score: 1, reasons: [] } as never;
    expect([0, 9].map((read) => isSuggested(sender("s@x.test", { suggestion, read, readKnown: 9 })))).toEqual([true, false]);
    expect(isSuggested(sender("s@x.test", { suggestion }))).toBe(true);
    expect(isSuggested(sender("k@x.test", { status: "kept", read: 0, readKnown: 9 }))).toBe(false);
  });
  it("puts senders whose reading is not known last, whichever way it sorts", () => {
    const three = list.slice(0, 3);
    expect(emails(sorted(three, { key: "read", direction: "asc" }))).toEqual(["a@x.test", "b@x.test", "c@x.test"]);
    expect(emails(sorted(three, { key: "read", direction: "desc" }))).toEqual(["b@x.test", "a@x.test", "c@x.test"]);
    expect(emails(sorted(three, { key: "emails", direction: "desc" }))).toEqual(["a@x.test", "c@x.test", "b@x.test"]);
  });
  it("takes only periods it knows", () => {
    expect([periodFrom("7", "90"), periodFrom("all", "90"), periodFrom("8", "90"), periodFrom(["7"], "90")]).toEqual(["7", "all", "90", "90"]);
  });
});

describe("bulk archive", () => {
  it("groups senders by category, keeps the order, and leaves out the empty ones", () => {
    const volume = (emails: number, inbox: number) => ({ emails, inbox, unread: 1, read: 0, readKnown: 0 });
    const category = { id: "c2", name: "News", color: "grey" };
    const groups = grouped(
      [{ id: "c1", name: "Team", color: "blue" }, category] as never,
      [{ id: "1", email: "q@x.test", name: null, category }, { id: "2", email: "r@x.test", name: null, category }, { id: "3", email: "s@x.test", name: null, category: null }, { id: "4", email: "silent@x.test", name: null, category }] as never,
      { 1: volume(2, 0), 2: volume(9, 4), 3: volume(1, 1) },
    );
    expect(groups.map((group) => [group.name, group.senders.map((item) => item.email)])).toEqual([["News", ["r@x.test", "q@x.test"]], ["No category", ["s@x.test"]]]);
    expect([left(groups[0]!.senders[1]!, "archive"), left(groups[0]!.senders[1]!, "mark_read")]).toEqual([0, 1]);
  });
});

describe("analytics", () => {
  const day = (day: string, received: number) => ({ day, received, read: 1, archived: 0, sent: 2 });
  it("adds days up to weeks, months and years", () => {
    const days = [day("2026-12-27", 1), day("2026-12-28", 2), day("2027-01-01", 4)];
    expect(binned(days, "day")).toHaveLength(3);
    expect(binned(days, "week").map((bin) => bin.received)).toEqual([1, 6]); // 27 December 2026 is a Sunday
    expect(binned(days, "month").map((bin) => [bin.label, bin.received, bin.sent])).toEqual([["Dec 2026", 3, 4], ["Jan 2027", 4, 2]]);
    expect(binned(days, "year").map((bin) => bin.label)).toEqual(["2026", "2027"]);
  });
  it("never draws more columns than can be told apart", () => {
    expect([grouping(undefined, 7), grouping(undefined, 90), grouping(undefined, 365)]).toEqual(["day", "week", "month"]);
    expect([grouping("day", 90), grouping("day", 365), grouping("week", 3650), grouping("nonsense", 30)]).toEqual(["day", "week", "month", "day"]);
    expect([mailPeriod("365"), mailPeriod("12"), mailPeriod(undefined)]).toEqual(["365", "30", "30"]);
  });
  it("says times briefly and which way they moved", () => {
    expect([axis(0), axis(2700), axis(6120), axis(259_200)]).toEqual(["0", "45 min", "1.7 h", "3 d"]);
    expect([speedChange(50, 100), speedChange(150, 100), speedChange(100, 100)]).toEqual(["50% faster", "50% slower", "No change"]);
  });
});
