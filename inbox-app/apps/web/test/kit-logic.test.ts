import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addDays, dateTimeProblem, daysInRange, formatRange, isDay, joinDateTime, matchPreset, rangeProblem, RANGE_PRESETS, splitDateTime } from "@/components/ui/date-range";
import { ticks } from "@/components/ui/Charts";
import { ICON_NAMES } from "@/components/ui/Icon";
import { comboKeys, isTypingTarget, matchesCombo } from "@/components/ui/keys";
import { clampPane, filterOptions, moveIndex, safeFilename, scrollToShow, toCodeText, tokenizeJson, windowRange } from "@/components/ui/list-logic";
import { badgeText, currentHref, foldGroup, groupNav, parseNavPrefs, serializeNavPrefs, sideOf, splitNav, surfacedSubs, type ShellNavItem } from "@/components/ui/nav-model";
import { placeFloating } from "@/components/ui/place";
import { addRecipients, formatRecipient, isEmail, parseRecipient, splitRecipients } from "@/components/ui/recipients";
import { diffLines, diffStats, diffWords } from "@/components/ui/text-diff";
import { devPagesEnabled, MAIN_GROUPS, NAV, NAV_GROUPS, visibleNav } from "@/lib/nav";
import { COUNTERS } from "@/lib/nav-badges";

describe("hotkeys", () => {
  it("treats text fields as typing, but not checkboxes, radios or buttons", () => {
    expect(isTypingTarget({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", type: "search" })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT", type: "date" })).toBe(true);
    expect(isTypingTarget({ tagName: "INPUT" })).toBe(true);
    expect(isTypingTarget({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTypingTarget({ tagName: "SELECT" })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    for (const type of ["checkbox", "radio", "button", "submit", "range", "CHECKBOX"]) expect(isTypingTarget({ tagName: "INPUT", type })).toBe(false);
    expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTypingTarget({ tagName: "A" })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it("matches combos the way they are written", () => {
    expect(matchesCombo({ key: "j" }, "j")).toBe(true);
    expect(matchesCombo({ key: "J", shiftKey: true }, "j")).toBe(false);
    expect(matchesCombo({ key: "A", shiftKey: true }, "shift+a")).toBe(true);
    expect(matchesCombo({ key: "k", ctrlKey: true }, "mod+k")).toBe(true);
    expect(matchesCombo({ key: "k", metaKey: true }, "mod+k")).toBe(true);
    expect(matchesCombo({ key: "k" }, "mod+k")).toBe(false);
    expect(matchesCombo({ key: "k", ctrlKey: true }, "k")).toBe(false);
    expect(matchesCombo({ key: "?", shiftKey: true }, "?")).toBe(true);
    expect(matchesCombo({ key: "Escape" }, "Escape")).toBe(true);
    expect(matchesCombo({ key: "n", altKey: true }, "alt+n")).toBe(true);
  });

  it("draws key caps for the reader's platform", () => {
    expect(comboKeys("mod+k", false)).toEqual(["Ctrl", "K"]);
    expect(comboKeys("mod+shift+k", true)).toEqual(["⌘", "⇧", "K"]);
    expect(comboKeys("Escape", false)).toEqual(["Esc"]);
    expect(comboKeys("ArrowDown", false)).toEqual(["↓"]);
    expect(comboKeys("?", false)).toEqual(["?"]);
  });
});

describe("navigation model", () => {
  const items: ShellNavItem[] = [
    { href: "/", label: "Activity" },
    { href: "/usage", label: "Usage", group: "Reports", badge: "usage" },
    { href: "/replies", label: "Replies", badge: "replies" },
    { href: "/replies/settings", label: "Reply settings", group: "Account" },
    { href: "/insights", label: "Insights", group: "Reports", badge: "insights" },
    { href: "/x", label: "Extra", group: "Unlisted" },
  ];

  it("groups in the given order, ungrouped first, unknown groups last", () => {
    const groups = groupNav(items, ["Account", "Reports"]);
    expect(groups.map((group) => group.name)).toEqual([null, "Account", "Reports", "Unlisted"]);
    expect(groups[2]!.items.map((item) => item.label)).toEqual(["Usage", "Insights"]);
  });

  it("marks one current screen: the most specific match", () => {
    expect(currentHref(items, "/")).toBe("/");
    expect(currentHref(items, "/replies")).toBe("/replies");
    expect(currentHref(items, "/replies/settings")).toBe("/replies/settings");
    expect(currentHref(items, "/replies/thread/9")).toBe("/replies");
    expect(currentHref(items, "/nowhere")).toBeNull();
  });

  it("a folded group keeps the current screen and totals the counts it hides", () => {
    const reports = groupNav(items, [])[1]!;
    const badges = { usage: { count: 2, label: "", tone: "info" as const }, insights: { count: 5, label: "", tone: "info" as const } };
    expect(foldGroup(reports, "/usage", badges)).toEqual({ shown: [items[1]], hiddenCount: 5 });
    expect(foldGroup(reports, "/", badges)).toEqual({ shown: [], hiddenCount: 7 });
    expect(badgeText(7)).toBe("7");
    expect(badgeText(120)).toBe("99+");
  });

  it("keeps the other screens behind More, except the open one and those where something went wrong", () => {
    const badges = { usage: { count: 2, label: "", tone: "bad" as const }, insights: { count: 5, label: "", tone: "info" as const } };
    const split = splitNav(items, "/x", badges);
    expect(split.daily.map((item) => item.href)).toEqual(["/", "/replies"]);
    expect(split.surfaced.map((item) => item.href)).toEqual(["/usage", "/x"]);
    expect(split.hiddenCount).toBe(5);
    expect(splitNav(items, "/", {}).surfaced).toEqual([]);
  });

  it("round-trips the saved sidebar choices and survives a bad cookie", () => {
    const prefs = { collapsed: ["Reports", "Developer"], rail: true, more: true };
    expect(parseNavPrefs(serializeNavPrefs(prefs))).toEqual(prefs);
    for (const bad of [undefined, "", "%7Bnot json", "42", encodeURIComponent('{"c":"Reports","r":"yes"}')]) expect(parseNavPrefs(bad)).toEqual({ collapsed: [], rail: false, more: false });
    expect(parseNavPrefs(encodeURIComponent('{"c":["A","A",5],"r":0}'))).toEqual({ collapsed: ["A"], rail: false, more: false });
  });
});

describe("lib/nav.ts", () => {
  it("lists each screen once, under a known group, with a known icon and counter", () => {
    expect(new Set(NAV.map((item) => item.href)).size).toBe(NAV.length);
    for (const item of NAV) {
      expect(item.href.startsWith("/")).toBe(true);
      if (item.group) expect(NAV_GROUPS).toContain(item.group);
      if (item.icon) expect(ICON_NAMES).toContain(item.icon);
      if (item.badge) expect(Object.keys(COUNTERS)).toContain(item.badge);
    }
  });

  it("keeps the everyday list short", () => {
    expect(NAV.filter((item) => MAIN_GROUPS.some((group) => group === item.group)).map((item) => item.label)).toEqual(["Today", "Chat", "Apps", "Rules", "Review queue", "Replies", "Channels", "Projects", "Attachments", "Bulk unsubscribe", "Bulk archive", "Analytics"]);
    expect(NAV.filter((item) => !item.sub && item.group === "Tools").map((item) => item.label)).toEqual(["Calendar", "Meetings", "Tasks", "People", "Leads", "Files", "Drafting"]);
    expect(NAV.filter((item) => !item.sub && !item.pinned)).toHaveLength(19);
    expect(NAV.filter((item) => item.pinned).map((item) => item.label)).toEqual(["Settings"]);
  });

  it("shows a page that is not listed when it is open or needs a look", () => {
    const bad = { failures: { count: 2, label: "", tone: "bad" as const }, learning: { count: 3, label: "", tone: "info" as const } };
    expect(surfacedSubs(NAV, null, {})).toEqual([]);
    expect(surfacedSubs(NAV, "/digest", bad).map((item) => item.href)).toEqual(["/failures", "/digest"]);
  });

  it("marks the screen a part belongs to, and knows the two sides", () => {
    expect(["/lab", "/lab/runs/1", "/activity", "/templates", "/rules/sets"].map((path) => currentHref(NAV, path))).toEqual(["/rules", "/rules", "/rules", "/rules", "/rules"]);
    expect(["/mail", "/mail/compose", "/mailing", "/", "/rules"].map(sideOf)).toEqual(["mail", "mail", "assistant", "assistant", "assistant"]);
  });

  it("hides the kit in production unless enabled, and the sandbox for real mailboxes", () => {
    expect(devPagesEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(devPagesEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(devPagesEnabled({ NODE_ENV: "production", ENABLE_KIT: "1" })).toBe(true);
    expect(devPagesEnabled({ NODE_ENV: "production", ENABLE_KIT: "true" })).toBe(false);
    const hrefs = (devPages: boolean, sandboxAccount: boolean) => visibleNav(NAV, { devPages, sandboxAccount }).map((item) => item.href);
    expect(hrefs(true, true)).toContain("/kit");
    expect(hrefs(true, true)).toContain("/sandbox");
    expect(hrefs(false, true)).not.toContain("/kit");
    expect(hrefs(false, true)).toContain("/sandbox");
    expect(hrefs(true, false)).not.toContain("/sandbox");
    expect(hrefs(false, false)).toHaveLength(NAV.filter((item) => !item.only).length);
  });
});

describe("recipients", () => {
  it("recognises addresses", () => {
    for (const good of ["a@b.co", "ann.lee+tag@mail.example.org", " padded@x.test "]) expect(isEmail(good)).toBe(true);
    for (const bad of ["", "ann", "ann@", "@x.test", "a b@x.test", "a@b", "a@@b.test", "a@b..test", "ann@x.test,", "<a@b.test>"]) expect(isEmail(bad)).toBe(false);
  });

  it("reads a name and an address", () => {
    expect(parseRecipient("Ann Lee <Ann@X.test>")).toEqual({ email: "ann@x.test", name: "Ann Lee" });
    expect(parseRecipient('"Lee, Ann" <ann@x.test>')).toEqual({ email: "ann@x.test", name: "Lee, Ann" });
    expect(parseRecipient("<ann@x.test>")).toEqual({ email: "ann@x.test" });
    expect(parseRecipient("mailto:ann@x.test")).toEqual({ email: "ann@x.test" });
    expect(formatRecipient({ email: "ann@x.test", name: "Lee, Ann" })).toBe('"Lee, Ann" <ann@x.test>');
    expect(parseRecipient(formatRecipient({ email: "ann@x.test", name: "Lee, Ann" }))).toEqual({ email: "ann@x.test", name: "Lee, Ann" });
  });

  it("splits a pasted list without breaking quoted names", () => {
    expect(splitRecipients('a@x.test; "Lee, Ann" <ann@x.test>,\nBob <bob@y.test>\tc@z.test')).toEqual(["a@x.test", '"Lee, Ann" <ann@x.test>', "Bob <bob@y.test>", "c@z.test"]);
    expect(splitRecipients("a@x.test b@y.test")).toEqual(["a@x.test", "b@y.test"]);
    expect(splitRecipients("Ann Lee <ann@x.test>")).toEqual(["Ann Lee <ann@x.test>"]);
    expect(splitRecipients(" , ;; ")).toEqual([]);
  });

  it("adds valid new addresses, counts repeats, and hands back what is not an address", () => {
    const result = addRecipients([{ email: "a@x.test" }], "A@X.test, Bob <bob@y.test>, nonsense; c@z.test, bob@y.test");
    expect(result.recipients).toEqual([{ email: "a@x.test" }, { email: "bob@y.test", name: "Bob" }, { email: "c@z.test" }]);
    expect(result.rejected).toEqual(["nonsense"]);
    expect(result.duplicates).toBe(2);
    expect(addRecipients([], "a@x.test, b@x.test, c@x.test", 2)).toMatchObject({ recipients: [{ email: "a@x.test" }, { email: "b@x.test" }], rejected: ["c@x.test"] });
  });
});

describe("dates", () => {
  it("moves days across months, years and leap days", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysInRange({ from: "2026-03-01", to: "2026-03-01" })).toBe(1);
    expect(daysInRange({ from: "2026-02-27", to: "2026-03-02" })).toBe(4);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-2-3")).toBe(false);
    expect(isDay("2026-02-28")).toBe(true);
  });

  it("builds shortcut ranges and recognises them again", () => {
    const today = "2026-03-15";
    const byId = Object.fromEntries(RANGE_PRESETS.map((preset) => [preset.id, preset.range(today)]));
    expect(byId.today).toEqual({ from: today, to: today });
    expect(byId["7d"]).toEqual({ from: "2026-03-09", to: today });
    expect(byId["30d"]).toEqual({ from: "2026-02-14", to: today });
    expect(byId.month).toEqual({ from: "2026-03-01", to: today });
    expect(matchPreset(byId["7d"]!, today)).toBe("7d");
    expect(matchPreset({ from: "2026-03-02", to: "2026-03-04" }, today)).toBeNull();
    expect(matchPreset(null, today)).toBeNull();
  });

  it("explains an unusable range in plain words", () => {
    expect(rangeProblem("", "2026-03-01")).toMatch(/Choose a start/);
    expect(rangeProblem("2026-03-05", "2026-03-01")).toMatch(/after the end/);
    expect(rangeProblem("2026-03-01", "2026-03-05", { min: "2026-03-02" })).toMatch(/earliest/);
    expect(rangeProblem("2026-03-01", "2026-03-05", { max: "2026-03-04" })).toMatch(/latest/);
    expect(rangeProblem("2026-01-01", "2026-03-05", { maxDays: 30 })).toMatch(/30 days or fewer/);
    expect(rangeProblem("2026-03-01", "2026-03-05", { min: "2026-03-01", max: "2026-03-05", maxDays: 5 })).toBeNull();
  });

  it("writes ranges compactly", () => {
    expect(formatRange({ from: "2026-03-03", to: "2026-03-03" })).toBe("3 Mar 2026");
    expect(formatRange({ from: "2026-03-03", to: "2026-03-09" })).toBe("3 – 9 Mar 2026");
    expect(formatRange({ from: "2026-02-28", to: "2026-03-03" })).toBe("28 Feb – 3 Mar 2026");
    expect(formatRange({ from: "2025-12-30", to: "2026-01-02" })).toBe("30 Dec 2025 – 2 Jan 2026");
  });

  it("joins and splits a local date-time, and checks its limits", () => {
    expect(splitDateTime("2026-03-03T09:30")).toEqual({ day: "2026-03-03", time: "09:30" });
    expect(splitDateTime("2026-03-03T09:30:00.000Z")).toEqual({ day: "2026-03-03", time: "09:30" });
    expect(splitDateTime("rubbish")).toEqual({ day: "", time: "" });
    expect(joinDateTime("2026-03-03", "09:30")).toBe("2026-03-03T09:30");
    expect(joinDateTime("2026-03-03", "")).toBe("");
    expect(dateTimeProblem("", { required: true })).toMatch(/Choose/);
    expect(dateTimeProblem("")).toBeNull();
    expect(dateTimeProblem("2026-03-03T09:30", { min: "2026-03-03T10:00" })).toMatch(/later/);
    expect(dateTimeProblem("2026-03-03T09:30", { max: "2026-03-03T09:00" })).toMatch(/earlier/);
    expect(dateTimeProblem("2026-03-03T09:30", { min: "2026-03-03T09:30", max: "2026-03-03T09:30" })).toBeNull();
  });
});

describe("text diff", () => {
  it("numbers kept, removed and added lines on each side", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc\nd")).toEqual([
      { op: "same", text: "a", before: 1, after: 1 },
      { op: "remove", text: "b", before: 2, after: null },
      { op: "add", text: "x", before: null, after: 2 },
      { op: "same", text: "c", before: 3, after: 3 },
      { op: "add", text: "d", before: null, after: 4 },
    ]);
    expect(diffStats(diffLines("a\nb", "a\nb"))).toEqual({ added: 0, removed: 0, changed: false });
    expect(diffLines("", "a")).toEqual([{ op: "add", text: "a", before: null, after: 1 }]);
    expect(diffLines("a\r\nb", "a\nb").every((row) => row.op === "same")).toBe(true);
  });

  it("marks changed words and can rebuild both texts from the parts", () => {
    const before = "When an email is from @shop.test, archive it.";
    const after = "When an email is from @shop.test or @store.test, label it and archive it.";
    const parts = diffWords(before, after);
    expect(parts.filter((part) => part.op !== "add").map((part) => part.text).join("")).toBe(before);
    expect(parts.filter((part) => part.op !== "remove").map((part) => part.text).join("")).toBe(after);
    expect(parts.some((part) => part.op === "add" && part.text.includes("store"))).toBe(true);
    expect(parts[0]).toEqual({ op: "same", text: "When an email is from @shop.test" });
  });

  it("stays correct on a large input", () => {
    const before = Array.from({ length: 3000 }, (_, index) => `line ${index}`);
    const after = [...before.slice(0, 1500), "inserted", ...before.slice(1500, 2999)];
    const stats = diffStats(diffLines(before.join("\n"), after.join("\n")));
    expect(stats).toEqual({ added: 1, removed: 1, changed: true });
  });
});

describe("lists, panes, options, code", () => {
  it("draws only the rows near the viewport", () => {
    expect(windowRange(0, 400, 40, 5000, 5)).toEqual({ start: 0, end: 16, offset: 0, total: 200000 });
    expect(windowRange(4000, 400, 40, 5000, 5)).toEqual({ start: 95, end: 116, offset: 3800, total: 200000 });
    const end = windowRange(10_000_000, 400, 40, 5000, 5);
    expect(end.end).toBe(5000);
    expect(end.end - end.start).toBeLessThan(30);
    expect(windowRange(0, 400, 40, 0)).toEqual({ start: 0, end: 0, offset: 0, total: 0 });
    expect(windowRange(0, 400, 40, 3).end).toBe(3);
  });

  it("keeps rows in their place when there are headings between them", () => {
    const bands = { at: [0, 3, 50], height: 32 };
    expect(windowRange(0, 400, 40, 100, 5, bands)).toMatchObject({ start: 0, offset: 0, total: 100 * 40 + 3 * 32 });
    // Row 45 stands under two headings; the third belongs to row 50.
    expect(windowRange(50 * 40 + 64, 400, 40, 100, 5, bands)).toMatchObject({ start: 45, offset: 45 * 40 + 64 });
    for (let top = 0; top <= 3600; top += 37) {
      const range = windowRange(top, 400, 40, 100, 0, bands);
      expect(range.offset).toBeLessThanOrEqual(top);
      const headings = bands.at.filter((at) => at >= range.start && at < range.end).length;
      const shown = range.offset + (range.end - range.start) * 40 + headings * 32;
      expect(range.end === 100 || shown >= top + 400).toBe(true);
    }
    // Going up to the first row of a group shows its heading too.
    expect(scrollToShow(3, 1000, 400, 40, bands)).toBe(3 * 40 + 32);
    expect(scrollToShow(50, 0, 400, 40, bands)).toBe(51 * 40 + 96 - 400);
  });

  it("scrolls just enough to show a row, and moves the highlight by key", () => {
    expect(scrollToShow(5, 0, 400, 40)).toBe(0);
    expect(scrollToShow(10, 0, 400, 40)).toBe(40);
    expect(scrollToShow(2, 400, 400, 40)).toBe(80);
    expect(moveIndex("ArrowDown", 0, 3)).toBe(1);
    expect(moveIndex("ArrowDown", 2, 3)).toBe(2);
    expect(moveIndex("ArrowUp", 0, 3)).toBe(0);
    expect(moveIndex("End", 0, 3)).toBe(2);
    expect(moveIndex("Home", 2, 3)).toBe(0);
    expect(moveIndex("PageDown", 5, 100, 10)).toBe(15);
    expect(moveIndex("PageUp", 5, 100, 10)).toBe(0);
    expect(moveIndex("a", 0, 3)).toBeNull();
    expect(moveIndex("ArrowDown", 0, 0)).toBeNull();
  });

  it("keeps a pane inside its limits and leaves room for the rest", () => {
    const limits = { min: 200, max: 600 };
    expect(clampPane(100, limits, 1200, 300)).toBe(200);
    expect(clampPane(900, limits, 1200, 300)).toBe(600);
    expect(clampPane(500, limits, 700, 300)).toBe(400);
    expect(clampPane(500, limits, 300, 300)).toBe(200);
  });

  it("filters options by every word and puts prefix matches first", () => {
    const options = [{ value: "1", label: "Daily receipts" }, { value: "2", label: "Receipts" }, { value: "3", label: "Leads", hint: "website receipts form" }, { value: "4", label: "Travel" }];
    expect(filterOptions(options, "rec").map((option) => option.value)).toEqual(["2", "1", "3"]);
    expect(filterOptions(options, "daily rec").map((option) => option.value)).toEqual(["1"]);
    expect(filterOptions(options, "  ").length).toBe(4);
    expect(filterOptions(options, "zzz")).toEqual([]);
    expect(filterOptions(options, "", 2).length).toBe(2);
  });

  it("colours JSON without losing a character", () => {
    const source = JSON.stringify({ name: "a \"quoted\" value", count: -1.5e3, on: true, none: null, list: [1, "two"] }, null, 2);
    const tokens = tokenizeJson(source);
    expect(tokens.map((token) => token.text).join("")).toBe(source);
    expect(tokens.filter((token) => token.kind === "key").map((token) => token.text)).toEqual(['"name"', '"count"', '"on"', '"none"', '"list"']);
    expect(tokens.find((token) => token.kind === "number")?.text).toBe("-1500");
    expect(tokenizeJson("[-1.5e3, 2E+4]").filter((token) => token.kind === "number").map((token) => token.text)).toEqual(["-1.5e3", "2E+4"]);
    expect(tokens.filter((token) => token.kind === "literal").map((token) => token.text)).toEqual(["true", "null"]);
    expect(tokens.filter((token) => token.kind === "string").map((token) => token.text)).toEqual(['"a \\"quoted\\" value"', '"two"']);
    expect(tokenizeJson("plain words").map((token) => token.kind)).toEqual(["text"]);
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(typeof toCodeText(loop)).toBe("string");
    expect(toCodeText("as is")).toBe("as is");
  });

  it("makes file names safe", () => {
    expect(safeFilename("rules/export: march?.json")).toBe("rules-export- march.json");
    expect(safeFilename("../../etc/passwd")).toBe("etc-passwd");
    expect(safeFilename("  ..hidden  ")).toBe("hidden");
    expect(safeFilename("")).toBe("download");
    expect(safeFilename("???", "export")).toBe("export");
    expect(safeFilename("CON.txt")).toBe("download.txt");
    expect(safeFilename("a".repeat(300) + ".csv")).toHaveLength(124);
    expect(safeFilename("line\nbreak\u0000.txt")).toBe("line-break.txt");
  });

  it("places floating things beside their anchor and inside the window", () => {
    const anchor = { top: 100, left: 100, right: 140, bottom: 140, width: 40, height: 40 };
    const view = { width: 800, height: 600 };
    expect(placeFloating(anchor, { width: 200, height: 100 }, view, "bottom-start")).toEqual({ top: 146, left: 100 });
    expect(placeFloating(anchor, { width: 200, height: 100 }, view, "right")).toEqual({ top: 70, left: 146 });
    // No room on the right: flips to the left. No room below: flips above. Never off-screen.
    expect(placeFloating({ ...anchor, left: 700, right: 740 }, { width: 200, height: 100 }, view, "right").left).toBe(494);
    expect(placeFloating({ ...anchor, top: 520, bottom: 560 }, { width: 200, height: 100 }, view, "bottom-start").top).toBe(414);
    expect(placeFloating({ ...anchor, left: 760, right: 800 }, { width: 200, height: 100 }, view, "bottom-start").left).toBe(592);
  });
});

describe("design tokens", () => {
  it("defines each colour once, for both themes", () => {
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
    const names = [...css.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((match) => match[1]!);
    const repeated = names.filter((name, index) => names.indexOf(name) !== index);
    expect(repeated).toEqual([]);
    // No second copy of the palette under a media query or a theme selector.
    expect(css).not.toMatch(/prefers-color-scheme/);
    expect(css).not.toMatch(/\[data-theme="dark"\]\s*\{[^}]*--/);
    for (const name of ["--bg", "--panel", "--ink", "--accent", "--bad", "--series-4"]) {
      expect(css).toMatch(new RegExp(`${name}: light-dark\\(#[0-9a-f]{6}, #[0-9a-f]{6}\\)`));
    }
  });
});

describe("chart axis", () => {
  it("never shows a fraction of a count, and still reaches past the largest value", () => {
    for (const max of [0, 1, 2, 3, 7, 9, 10, 24, 99, 1234]) {
      const axis = ticks(0, max, true);
      expect(axis.every(Number.isInteger)).toBe(true);
      expect(axis.at(-1)).toBeGreaterThanOrEqual(max);
      expect(axis.length).toBeLessThanOrEqual(7);
    }
    expect(ticks(0, 1, true)).toEqual([0, 1]);
    expect(ticks(0, 1)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});
