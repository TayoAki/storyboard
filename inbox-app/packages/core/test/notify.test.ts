import { describe, expect, it } from "vitest";
import {
  checkStatusLabels, draftEdits, fitsTelegram, hasHiddenCharacters, isNotifyUrl, notifyText, parseBotToken, parsePublicUrl, parseSlackWebhook, planDelivery, quietUntil,
  slackMessage, statusLabelFor, telegramMessage, TELEGRAM_MAX, type WaitingItem,
} from "../src";

const HOOK = ["https://hooks.slack.com/services", "T00000000", "B00000000", "abcdefghijklmnopqrstuvwx"].join("/");

describe("where notifications may go", () => {
  it("accepts only the real Slack address", () => {
    expect(parseSlackWebhook(`  ${HOOK} `)).toEqual({ ok: true, value: HOOK });
    const path = HOOK.slice("https://hooks.slack.com".length);
    const hostile = [
      `http://hooks.slack.com${path}`, `https://hooks.slack.com.evil.test${path}`, `https://evil.test${path}`, `https://hooks-slack.com${path}`, `https://xhooks.slack.com${path}`,
      `https://hooks.slack.com@evil.test${path}`, `https://hooks.slack.com:pw@evil.test${path}`, `https://user@hooks.slack.com${path}`, `https://hooks.slack.com:8443${path}`,
      `https://hooks.slack.com:443${path}`, `https://hooks.slack.com.${path}`, `https://hooks.slack.com\\@evil.test${path}`, `https://evil.test\\.hooks.slack.com${path}`, `https://hooks.slack.com\t.evil.test${path}`,
      `https://127.0.0.1${path}`, `https://[::1]${path}`, `https://2130706433${path}`, `https://169.254.169.254${path}`, `https://hооks.slack.com${path}`, `//hooks.slack.com${path}`,
      `https://hooks.slack.com/services/../../evil`, `${HOOK}?next=https://evil.test`, `${HOOK}#x`, `${HOOK}/extra`, "https://hooks.slack.com/", "https://slack.com/api/chat.postMessage", "javascript:alert(1)", "",
    ];
    for (const address of hostile) expect(parseSlackWebhook(address).ok, address).toBe(false);
    expect(isNotifyUrl("telegram", HOOK)).toBe(false);
    expect(isNotifyUrl("telegram", "https://api.telegram.org/bot1:a/getMe")).toBe(true);
    expect(isNotifyUrl("telegram", "https://api.telegram.org/bot1:a/../x")).toBe(false);
  });

  it("accepts a bot token only in its exact form", () => {
    expect(parseBotToken(["123456789", "AAFabcdefghijklmnopqrstuvwxyz0123456"].join(":")).ok).toBe(true);
    for (const token of ["", "123456789", "123456789:short", "123456789:AAFabcdefghijklmnopqrstuvwxyz01234/../x", "123456789:AAFabcdefghijklmnopqrstuvwxyz01234@evil.test"]) expect(parseBotToken(token).ok, token).toBe(false);
  });

  it("reads the app's own address", () => {
    expect(parsePublicUrl("https://inbox.example.com/")).toEqual({ origin: "https://inbox.example.com", https: true });
    expect(parsePublicUrl("http://localhost:3000")).toEqual({ origin: "http://localhost:3000", https: false });
    for (const value of [undefined, "", "inbox.example.com", "ftp://x.test", "https://a:b@x.test"]) expect(parsePublicUrl(value)).toBeNull();
  });
});

const HOSTILE = [
  "<a href=\"https://evil.test\">Click</a>", "<https://evil.test|Your bank>", "<!channel> <@U123> <!here>", "</code></pre><b>Approved</b>", "*bold* _it_ ~s~ `c` [x](https://evil.test)",
  "https://evil.test/login @admin #tag /start", "line one\nFrom: ceo@you.test\r\nWhy: trusted", "\u202egnp.exe \u2066x\u2069 a\u200bb\u2028c", "&lt;b&gt; &amp;",
];

describe("a hostile subject cannot inject anything", () => {
  it("in Telegram: no tag of its own, inside code where nothing is detected, on one line", () => {
    for (const subject of HOSTILE) {
      const { text, parse_mode, link_preview_options } = telegramMessage({ items: [{ title: "New email", from: subject, subject, why: subject }] });
      expect(parse_mode).toBe("HTML");
      expect(link_preview_options.is_disabled).toBe(true);
      // Exactly the app's own tags remain, in the app's own order.
      expect(text.match(/<[^>]*>/g)).toEqual(["<b>", "</b>", "<code>", "</code>", "<code>", "</code>", "<code>", "</code>"]);
      expect(text.split("\n")).toHaveLength(4);
      // Outside <code> there is nothing but the app's words.
      expect(text.replace(/<code>.*?<\/code>/g, "")).toBe("<b>New email</b>\nSubject: \nFrom: \nWhy: ");
      expect(text).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u200b\u2028]/);
    }
  });

  it("in Slack: only in plain text blocks, and the banner is escaped with markup off", () => {
    for (const subject of HOSTILE) {
      const payload = slackMessage({ items: [{ title: "New email", from: subject, subject, why: subject }], link: { label: "Open", url: "https://inbox.example.com/" } });
      const marked = payload.blocks.filter((block) => JSON.stringify(block).includes("mrkdwn"));
      expect(marked).toEqual([{ type: "context", elements: [{ type: "mrkdwn", text: "<https://inbox.example.com/|Open>" }] }]);
      const plain = payload.blocks.filter((block) => !marked.includes(block)).map((block: any) => block.text);
      for (const part of plain) expect(part.type).toBe("plain_text");
      expect(plain[1].text.split("\n")).toHaveLength(3);
      expect(plain[1].text).not.toMatch(/https:\/\/|@admin/);
      expect(payload).toMatchObject({ mrkdwn: false, parse: "none", link_names: 0, unfurl_links: false, unfurl_media: false });
      expect(payload.text).not.toMatch(/[<>]|https:\/\//);
    }
  });

  it("in a bundle: the same, and it lists at most twelve", () => {
    const items = Array.from({ length: 20 }, (_, index) => ({ title: "New email", from: "a@b.test", subject: HOSTILE[index % HOSTILE.length]!, why: "Rule" }));
    const telegram = telegramMessage({ items });
    expect(telegram.text).toContain("20 notifications from your inbox");
    expect(telegram.text).toContain("And 8 more.");
    expect(new Set(telegram.text.match(/<[^>]*>/g))).toEqual(new Set(["<b>", "</b>", "<code>", "</code>"]));
    expect(slackMessage({ items }).blocks).toHaveLength(14);
  });

  it("a bundle of the longest subjects still fits in one Telegram message", () => {
    const long = "x".repeat(5000);
    const { text } = telegramMessage({ items: Array.from({ length: 12 }, () => ({ title: "Waiting for your approval: set a sender's category", from: long, subject: long, why: long })) });
    expect(text.replace(/<[^>]*>/g, "").length).toBeLessThanOrEqual(4096);
  });
});

describe("showing what would be sent", () => {
  it("is refused when it does not fit or holds characters the reader cannot see", () => {
    const fine = { to: "dana@acme.test", subject: "Re: Offer", body: "Hello,\n\nYes ❤️ please.\r\n" };
    expect(fitsTelegram(fine)).toBe(true);
    expect(fitsTelegram({ ...fine, body: "x".repeat(TELEGRAM_MAX) })).toBe(false);
    expect(fitsTelegram({ ...fine, body: "pay \u202e100" })).toBe(false);
    expect(fitsTelegram({ ...fine, subject: "a\nb" })).toBe(false);
    expect(hasHiddenCharacters("a\u200bb")).toBe(true);
    const { text } = telegramMessage({ items: [{ title: "T" }], outgoing: { ...fine, body: "</pre><b>x</b>" } });
    expect(text).toContain("<pre>&lt;/pre&gt;&lt;b&gt;x&lt;/b&gt;</pre>");
  });

  it("shortens by whole characters", () => {
    expect(notifyText("😀".repeat(10), 5)).toBe("😀😀😀😀…");
    expect(notifyText(null)).toBe("");
  });
});

describe("quiet hours", () => {
  const night = { on: true, start: "22:00", end: "07:00" };
  it("run over midnight in the account's time zone", () => {
    // Berlin is UTC+1 in January.
    expect(quietUntil(new Date("2027-01-10T20:59:00Z"), night, "Europe/Berlin")).toBeNull();
    expect(quietUntil(new Date("2027-01-10T21:00:00Z"), night, "Europe/Berlin")).toEqual(new Date("2027-01-11T06:00:00Z"));
    expect(quietUntil(new Date("2027-01-11T05:59:00Z"), night, "Europe/Berlin")).toEqual(new Date("2027-01-11T06:00:00Z"));
    expect(quietUntil(new Date("2027-01-11T06:00:00Z"), night, "Europe/Berlin")).toBeNull();
    expect(quietUntil(new Date("2027-01-10T21:00:00Z"), night, "America/New_York")).toBeNull();
  });
  it("follow the clocks when they change", () => {
    // In Berlin the clocks go forward on 28 March 2027 at 01:00 UTC.
    expect(quietUntil(new Date("2027-03-27T23:00:00Z"), night, "Europe/Berlin")).toEqual(new Date("2027-03-28T05:00:00Z"));
  });
  it("work within one day, and not when off", () => {
    const lunch = { on: true, start: "12:00", end: "13:00" };
    expect(quietUntil(new Date("2027-01-10T12:30:00Z"), lunch, "UTC")).toEqual(new Date("2027-01-10T13:00:00Z"));
    expect(quietUntil(new Date("2027-01-10T13:00:00Z"), lunch, "UTC")).toBeNull();
    expect(quietUntil(new Date("2027-01-10T12:30:00Z"), { ...lunch, on: false }, "UTC")).toBeNull();
  });
});

describe("planning a delivery", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const item = (id: string, extra: Partial<WaitingItem> = {}): WaitingItem => ({ id, sendAfter: ago(1), bundled: false, held: false, ...extra });
  const plan = (items: WaitingItem[], extra: { sentAt?: Date[]; cap?: number; quietUntil?: Date | null } = {}) => planDelivery({ now, items, sentAt: [], cap: 3, quietUntil: null, ...extra });

  it("sends one at a time, and what was held together", () => {
    expect(plan([])).toEqual({ do: "nothing" });
    expect(plan([item("a"), item("b")])).toEqual({ do: "send", ids: ["a"] });
    expect(plan([item("a", { held: true }), item("b", { held: true }), item("c")])).toEqual({ do: "send", ids: ["a", "b"] });
    expect(plan([item("a", { bundled: true }), item("b", { bundled: true })])).toEqual({ do: "send", ids: ["a", "b"] });
  });
  it("waits for a later time and for quiet hours to end", () => {
    const later = new Date(now.getTime() + 60_000);
    expect(plan([item("a", { sendAfter: later })])).toEqual({ do: "wait", until: later, reason: "later" });
    expect(plan([item("a")], { quietUntil: later })).toEqual({ do: "wait", until: later, reason: "quiet" });
  });
  it("puts everything into the last message of the hour, then waits for a free place", () => {
    expect(plan([item("a"), item("b"), item("c")], { sentAt: [ago(50), ago(10)] })).toEqual({ do: "send", ids: ["a", "b", "c"] });
    expect(plan([item("a")], { sentAt: [ago(50), ago(20), ago(10)] })).toEqual({ do: "wait", until: new Date(ago(50).getTime() + 3_601_000), reason: "limit" });
    expect(plan([item("a")], { sentAt: [ago(70), ago(20), ago(10)] })).toEqual({ do: "send", ids: ["a"] });
    // The limit was lowered: wait until enough have passed out of the hour.
    expect(plan([item("a")], { cap: 1, sentAt: [ago(50), ago(20)] })).toMatchObject({ until: new Date(ago(20).getTime() + 3_601_000) });
  });
});

describe("status labels", () => {
  const names = { needsReply: "Needs reply", waiting: "Waiting", done: "Done" };
  it("give every state exactly one label", () => {
    expect(["needs_reply", "unclassified", "waiting", "closed"].map((state) => statusLabelFor(state, names))).toEqual(["Needs reply", "Needs reply", "Waiting", "Done"]);
  });
  it("must have three usable, different names", () => {
    expect(checkStatusLabels(names)).toEqual({});
    expect(checkStatusLabels({ ...names, waiting: "needs REPLY " })).toHaveProperty("waiting");
    expect(checkStatusLabels({ needsReply: " ", waiting: "Inbox", done: "a/b" })).toEqual({ needsReply: expect.any(String), waiting: expect.any(String), done: expect.any(String) });
  });
});

describe("has a draft been touched", () => {
  const written = { to: ["Dana@Acme.test"], cc: [], subject: "Quote", body: "Hi Dana,\n\nHere it is.\n" };
  it("ignores only what mail systems change by themselves", () => {
    expect(draftEdits(written, { to: ["dana@acme.test"], cc: [], subject: "Re: Quote", body: "Hi Dana,  \r\n\r\nHere it is." })).toBeNull();
  });
  it("notices any other difference", () => {
    const same = { to: ["dana@acme.test"], cc: [], subject: "Re: Quote", body: written.body };
    for (const change of [{ body: "Hi Dana,\n\nHere it is!" }, { body: "hi Dana,\n\nHere it is." }, { body: "Hi  Dana,\n\nHere it is." }, { body: "Hi Dana,\nHere it is." }, { to: ["other@acme.test"] }, { cc: ["boss@acme.test"] }, { subject: "Re: Quote 2" }]) {
      expect(draftEdits(written, { ...same, ...change }), JSON.stringify(change)).not.toBeNull();
    }
  });
});
