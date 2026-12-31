import { describe, expect, it } from "vitest";
import { findMessageUnsubscribeLink, isAutoReply, isListMail, makeSnippet, parseListUnsubscribe, parseMessageHeaders } from "../src";

describe("parseListUnsubscribe", () => {
  it("reads an https link and a mailto entry, in either order", () => {
    expect(parseListUnsubscribe("<https://brand.test/u/1>, <mailto:leave@brand.test?subject=unsubscribe>")).toEqual({
      url: "https://brand.test/u/1",
      mailto: "mailto:leave@brand.test?subject=unsubscribe",
    });
    expect(parseListUnsubscribe("<mailto:leave@brand.test>,<https://brand.test/u/2>")).toEqual({ url: "https://brand.test/u/2", mailto: "mailto:leave@brand.test" });
  });

  it("takes the first https link and ignores http", () => {
    expect(parseListUnsubscribe("<http://brand.test/plain>, <https://brand.test/a>, <https://brand.test/b>")).toEqual({ url: "https://brand.test/a" });
    expect(parseListUnsubscribe("<http://brand.test/plain>")).toEqual({});
  });

  it("copes with folded headers and ignores anything outside angle brackets", () => {
    expect(parseListUnsubscribe("<https://brand.test/u?id=1\r\n &t=2>,\r\n  <mailto:x@brand.test>")).toEqual({ url: "https://brand.test/u?id=1&t=2", mailto: "mailto:x@brand.test" });
    expect(parseListUnsubscribe("https://brand.test/not-bracketed")).toEqual({});
    expect(parseListUnsubscribe("")).toEqual({});
    expect(parseListUnsubscribe(null)).toEqual({});
  });

  it("drops a mailto whose address is not an address", () => {
    expect(parseListUnsubscribe("<mailto:not-an-address>")).toEqual({});
    expect(parseListUnsubscribe("<mailto:?subject=x>")).toEqual({});
  });
});

describe("parseMessageHeaders", () => {
  it("builds the typed headers from name/value pairs, whatever the case of the names", () => {
    expect(
      parseMessageHeaders([
        { name: "LIST-UNSUBSCRIBE", value: "<https://brand.test/u>" },
        { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" },
        { name: "list-id", value: "Brand  news\r\n <news.brand.test>" },
        { name: "Precedence", value: "Bulk" },
        { name: "Auto-Submitted", value: "Auto-Generated; owner=nobody" },
        { name: "Subject", value: "ignored" },
      ]),
    ).toEqual({
      listUnsubscribe: { url: "https://brand.test/u", oneClick: true },
      listId: "Brand news <news.brand.test>",
      precedence: "bulk",
      autoSubmitted: "auto-generated",
    });
  });

  it("accepts a plain object, and returns undefined when no header the app reads is there", () => {
    expect(parseMessageHeaders({ "Auto-Submitted": "auto-replied" })).toEqual({ autoSubmitted: "auto-replied" });
    expect(parseMessageHeaders({ Subject: "Hello", "List-Id": "  " })).toBeUndefined();
    expect(parseMessageHeaders({})).toBeUndefined();
    expect(parseMessageHeaders(null)).toBeUndefined();
    // A List-Unsubscribe with nothing usable in it is as good as absent.
    expect(parseMessageHeaders({ "List-Unsubscribe": "<http://brand.test/u>" })).toBeUndefined();
  });

  it("uses the first value when a header repeats", () => {
    expect(parseMessageHeaders([{ name: "Precedence", value: "list" }, { name: "Precedence", value: "junk" }])).toEqual({ precedence: "list" });
  });
});

describe("isAutoReply and isListMail", () => {
  it("an automatic reply is anything Auto-Submitted except 'no', or Precedence auto_reply", () => {
    expect(isAutoReply({ headers: { autoSubmitted: "auto-replied" } })).toBe(true);
    expect(isAutoReply({ headers: { autoSubmitted: "auto-notified" } })).toBe(true);
    expect(isAutoReply({ headers: { precedence: "auto_reply" } })).toBe(true);
    expect(isAutoReply({ headers: { autoSubmitted: "no" } })).toBe(false);
    expect(isAutoReply({ headers: { precedence: "bulk" } })).toBe(false);
    expect(isAutoReply({})).toBe(false);
  });

  it("list mail has a List-Id, a List-Unsubscribe or a bulk precedence", () => {
    expect(isListMail({ headers: { listId: "x" } })).toBe(true);
    expect(isListMail({ headers: { listUnsubscribe: { mailto: "mailto:x@y.test" } } })).toBe(true);
    expect(isListMail({ headers: { precedence: "junk" } })).toBe(true);
    expect(isListMail({ headers: { precedence: "auto_reply" } })).toBe(false);
    expect(isListMail({})).toBe(false);
  });
});

describe("findMessageUnsubscribeLink", () => {
  const body = "News!\n\nUnsubscribe: https://mail.brand.test/body-link";

  it("prefers the header link over the body", () => {
    expect(findMessageUnsubscribeLink({ bodyText: body, headers: { listUnsubscribe: { url: "https://mail.brand.test/header-link" } } })).toEqual({
      url: "https://mail.brand.test/header-link", host: "mail.brand.test", source: "header",
    });
  });

  it("falls back to the body when there is no header, or only a mailto", () => {
    expect(findMessageUnsubscribeLink({ bodyText: body })).toEqual({ url: "https://mail.brand.test/body-link", host: "mail.brand.test", source: "body" });
    expect(findMessageUnsubscribeLink({ bodyText: body, headers: { listUnsubscribe: { mailto: "mailto:leave@brand.test" } } })?.source).toBe("body");
    expect(findMessageUnsubscribeLink({ bodyText: "No link here", headers: { listUnsubscribe: { mailto: "mailto:leave@brand.test" } } })).toBeNull();
  });

  it.each([
    "http://brand.test/u",
    "https://user:pass@brand.test/u",
    "https://brand.test:8443/u",
    "https://127.0.0.1/u",
    "https://localhost/u",
    "https://intranet.corp/u",
    "javascript:alert(1)",
    "https://brand.test/u\nhttps://evil.test",
  ])("applies the same safety checks to a header link as to a body link: %s", (url) => {
    // An unsafe header link is ignored, not repaired, and the body is used instead.
    expect(findMessageUnsubscribeLink({ bodyText: body, headers: { listUnsubscribe: { url } } })).toMatchObject({ source: "body", url: "https://mail.brand.test/body-link" });
    expect(findMessageUnsubscribeLink({ bodyText: "nothing", headers: { listUnsubscribe: { url } } })).toBeNull();
  });

  it("works end to end from a raw header value", () => {
    const headers = parseMessageHeaders({ "List-Unsubscribe": "<mailto:leave@brand.test>, <https://mail.brand.test/u?id=9>" });
    expect(findMessageUnsubscribeLink({ bodyText: "", headers })).toMatchObject({ url: "https://mail.brand.test/u?id=9", source: "header" });
  });
});

describe("makeSnippet", () => {
  it("collapses whitespace, drops quoted lines and cuts long text", () => {
    expect(makeSnippet("Hello\n\n  there\n> quoted line\nbye")).toBe("Hello there bye");
    expect(makeSnippet("x".repeat(300), 20)).toBe(`${"x".repeat(19)}…`);
    expect(makeSnippet("")).toBe("");
    expect(makeSnippet(null)).toBe("");
  });
});
