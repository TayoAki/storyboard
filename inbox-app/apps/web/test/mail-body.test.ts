import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { classifyUrl, linkify, splitQuoted, type Segment } from "@/components/mail/body";
import { MessageBody } from "@/components/mail/MessageBody";

const links = (text: string) => linkify(text).filter((segment): segment is Extract<Segment, { type: "link" }> => segment.type === "link");
const plain = (text: string) => linkify(text).every((segment) => segment.type === "text");
const joined = (text: string) => linkify(text).map((segment) => segment.text).join("");

describe("linkify", () => {
  it("makes a link only from a plain http or https address, shown as written", () => {
    const segments = linkify("See https://example.test/a?b=1 and http://plain.test.");
    expect(segments).toEqual([
      { type: "text", text: "See " },
      { type: "link", text: "https://example.test/a?b=1", href: "https://example.test/a?b=1", host: "example.test", showHost: false },
      { type: "text", text: " and " },
      { type: "link", text: "http://plain.test", href: "http://plain.test/", host: "plain.test", showHost: false },
      { type: "text", text: "." },
    ]);
  });

  it("never loses or rewrites a character of the text", () => {
    for (const text of ["", "no links", "a https://x.test/(y) b", "<b>https://x.test</b>", "https://user@evil.test/ and https://ok.test", "x\n\nhttps://a.test,\nhttps://b.test!"]) expect(joined(text)).toBe(text);
  });

  it("leaves script, data and other schemes as text", () => {
    for (const text of [
      "javascript:alert(1)", "JaVaScRiPt:alert(document.cookie)", "javascript://example.test/%0aalert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)",
      "file:///etc/passwd", "mailto:someone@example.test", "ftp://files.test/a", "www.example.test/path", "example.test", "chrome://settings", "blob:https://example.test/1234",
    ]) expect(plain(text), text).toBe(true);
  });

  it("does not link an address glued to a word or hidden inside another scheme", () => {
    expect(plain("xhttps://example.test")).toBe(true);
    expect(plain("view-source:https://example.test")).toBe(true);
    expect(plain("javascript:https://example.test")).toBe(true);
  });

  it("keeps markup as text: each address in it links only to itself", () => {
    const body = '<a href="https://evil.test/login">https://bank.test/login</a><img src="https://track.test/p.gif" onerror="alert(1)"><script>x</script>';
    expect(joined(body)).toBe(body);
    expect(links(body).map((link) => [link.text, link.href])).toEqual([
      ["https://evil.test/login", "https://evil.test/login"],
      ["https://bank.test/login", "https://bank.test/login"],
      ["https://track.test/p.gif", "https://track.test/p.gif"],
    ]);
  });

  it("does the same for markdown-style links with misleading text", () => {
    const found = links("[https://bank.test](https://evil.test/steal)");
    expect(found.map((link) => link.host)).toEqual(["bank.test", "evil.test"]);
    expect(found.every((link) => link.text === link.href || `${link.text}/` === link.href)).toBe(true);
  });

  it("refuses to link an address that hides its destination behind a user name", () => {
    expect(linkify("https://bank.test@evil.test/login")).toEqual([{ type: "unsafe", text: "https://bank.test@evil.test/login", host: "evil.test", reason: expect.any(String) }]);
    expect(classifyUrl("https://bank.test:secret@evil.test/")?.type).toBe("unsafe");
    expect(classifyUrl("https://bank.test%2Flogin@evil.test/")?.type).toBe("unsafe");
  });

  it("names the real host for look-alike letters, encoded names and very long addresses", () => {
    const cyrillic = links("https://p\u0430ypal.test/signin")[0]!;
    expect(cyrillic.host).toBe("xn--pypal-4ve.test");
    expect(cyrillic.showHost).toBe(true);
    expect(links("https://xn--pypal-4ve.test/")[0]!.showHost).toBe(true);
    expect(links(`https://bank.test.${"a".repeat(80)}.evil.test/`)[0]).toMatchObject({ showHost: true, host: expect.stringMatching(/evil\.test$/) });
    expect(links("https://EXAMPLE.test/Path")[0]).toMatchObject({ host: "example.test", showHost: false });
  });

  it("drops trailing punctuation and unbalanced brackets from an address", () => {
    expect(links("(see https://example.test/a).")[0]!.text).toBe("https://example.test/a");
    expect(links("https://example.test/wiki/Thing_(disambiguation)")[0]!.text).toBe("https://example.test/wiki/Thing_(disambiguation)");
    expect(links("“https://example.test/x”")[0]!.text).toBe("https://example.test/x");
  });

  it("stops an address at control and invisible characters", () => {
    expect(links("https://example.test/a\u202ecod.exe")[0]!.text).toBe("https://example.test/a");
    expect(links("https://example.test\u200b.evil.test/")[0]!.host).toBe("example.test");
    expect(plain(`https://${"a".repeat(3000)}.test/`)).toBe(true);
    expect(plain("https://")).toBe(true);
    expect(plain("http://[bad/")).toBe(true);
  });
});

describe("splitQuoted", () => {
  it("folds an “On … wrote:” quote", () => {
    const body = "Sounds good.\n\nDana\n\nOn Tue, 1 Dec 2026, 10:02, Sam <sam@x.test> wrote:\n> Can we meet?\n> Thursday works.";
    expect(splitQuoted(body)).toEqual({ visible: "Sounds good.\n\nDana", quoted: "On Tue, 1 Dec 2026, 10:02, Sam <sam@x.test> wrote:\n> Can we meet?\n> Thursday works." });
  });

  it("folds a wrapped “On … wrote:” line, a plain run of > lines, and divider styles", () => {
    expect(splitQuoted("Yes.\n\nOn Tue, 1 Dec 2026 at 10:02, Sam Example\n<sam@x.test> wrote:\n> Hello").quoted).toMatch(/^On Tue/);
    expect(splitQuoted("Yes.\n\n> earlier line\n>\n> another").visible).toBe("Yes.");
    expect(splitQuoted("Fine by me.\n\n-----Original Message-----\nFrom: Sam\nSubject: Hi\n\nHello").visible).toBe("Fine by me.");
    expect(splitQuoted("Fine.\n\nFrom: Sam Example\nSent: Tuesday\nTo: Dana\nSubject: Hi\n\nHello").visible).toBe("Fine.");
  });

  it("does not fold ordinary text", () => {
    for (const body of ["Just a note.", "The report said he wrote: nothing.\nMore text follows here.", "> a quote first\nand then my answer below it", "From: the heart, with thanks."]) expect(splitQuoted(body)).toEqual({ visible: body, quoted: null });
  });

  it("shows everything when the whole message is a quote", () => {
    const body = "> only quoted\n> text";
    expect(splitQuoted(body)).toEqual({ visible: body, quoted: null });
  });
});

describe("MessageBody", () => {
  const render = (body: string) => renderToStaticMarkup(createElement(MessageBody, { body }));

  it("prints markup as text and creates no element from it", () => {
    const html = render('<img src="https://track.test/p.gif" onerror="alert(1)"><script>alert(2)</script><iframe src="https://evil.test"></iframe>\njavascript:alert(3)');
    expect(html).not.toMatch(/<(img|script|iframe|form|style|object|embed|link|meta)\b/i);
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(html).toContain("javascript:alert(3)");
    expect(html).not.toMatch(/href="javascript:/i);
  });

  it("opens links in a new tab without opener or referrer, and only http(s) ones", () => {
    const html = render("Go to https://example.test/a or javascript:alert(1) or https://a.test@b.test/");
    const anchors = [...html.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toContain('href="https://example.test/a"');
    expect(anchors[0]).toContain('rel="noopener noreferrer nofollow"');
    expect(anchors[0]).toContain('target="_blank"');
    expect(anchors[0]).toMatch(/referrerPolicy="no-referrer"/i);
    expect(html).toContain("It really goes to");
    expect(html).toContain("b.test");
  });

  it("hides the quoted part until asked", () => {
    const html = render("My answer.\n\nOn Tue, 1 Dec 2026, Sam wrote:\n> the earlier secret text");
    expect(html).toContain("My answer.");
    expect(html).toContain("Show quoted text");
    expect(html).not.toContain("the earlier secret text");
  });
});
