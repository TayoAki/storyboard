import { describe, expect, it } from "vitest";
import { findUnsubscribeLink, isBlockableAddress, isSafeUnsubscribeUrl, senderDomain, suggestSender, unsubscribeHost } from "../src";

const url = (body: string) => findUnsubscribeLink(body)?.url ?? null;

describe("findUnsubscribeLink: finds", () => {
  it("a labelled link in a plain-text footer", () => {
    expect(findUnsubscribeLink("Spring sale!\n\nUnsubscribe: https://mail.brand.test/u/abc123")).toEqual({
      url: "https://mail.brand.test/u/abc123",
      host: "mail.brand.test",
    });
  });

  it("a link on the line after the words", () => {
    expect(url("Don't want these emails? Unsubscribe here:\nhttps://brand.test/leave?id=9")).toBe("https://brand.test/leave?id=9");
  });

  it("a link followed by the words", () => {
    expect(url("Go to https://brand.test/prefs/77 to unsubscribe.")).toBe("https://brand.test/prefs/77");
  });

  it("a link whose own path says unsubscribe, with no words near it", () => {
    expect(url("Footer\nhttps://brand.test/email/unsubscribe?token=xyz\nBrand Inc, 1 Main St")).toBe("https://brand.test/email/unsubscribe?token=xyz");
  });

  it("an HTML link by its text, and decodes &amp;", () => {
    const body = '<p>Hello</p><a href="https://brand.test/x?a=1&amp;b=2" style="color:#999">Unsubscribe</a>';
    expect(url(body)).toBe("https://brand.test/x?a=1&b=2");
  });

  it("a markdown link, without the closing bracket", () => {
    expect(url("[Unsubscribe](https://brand.test/out/55) | [Privacy](https://brand.test/privacy)")).toBe("https://brand.test/out/55");
  });

  it("a link in angle brackets or ending a sentence, without the punctuation", () => {
    expect(url("To unsubscribe visit <https://brand.test/bye>.")).toBe("https://brand.test/bye");
    expect(url("To opt out, go to https://brand.test/bye.")).toBe("https://brand.test/bye");
    expect(url("(unsubscribe: https://brand.test/bye)")).toBe("https://brand.test/bye");
  });

  it("the right one of several links", () => {
    const body = "View in browser: https://brand.test/view/1  Unsubscribe: https://brand.test/stop/1  Privacy: https://brand.test/privacy";
    expect(url(body)).toBe("https://brand.test/stop/1");
  });

  it("the words in other languages and in capitals", () => {
    expect(url("Pour vous désabonner : https://marque.test/d/1")).toBe("https://marque.test/d/1");
    expect(url("Newsletter abbestellen: https://marke.test/a/1")).toBe("https://marke.test/a/1");
    expect(url("Para darse de baja: https://marca.test/b/1")).toBe("https://marca.test/b/1");
    expect(url("UNSUBSCRIBE HERE: https://brand.test/U/1")).toBe("https://brand.test/U/1");
    expect(url("Manage your preferences: https://brand.test/p/1")).toBe("https://brand.test/p/1");
  });

  it("the footer link when two qualify equally", () => {
    expect(url("Unsubscribe: https://brand.test/a\n\nlots of text\n\nUnsubscribe: https://brand.test/b")).toBe("https://brand.test/b");
  });
});

describe("findUnsubscribeLink: rejects", () => {
  it("empty input and bodies without a link", () => {
    expect(url("")).toBeNull();
    expect(findUnsubscribeLink(null)).toBeNull();
    expect(url("To unsubscribe, reply STOP.")).toBeNull();
  });

  it("anything that is not https", () => {
    expect(url("Unsubscribe: http://brand.test/u/1")).toBeNull();
    expect(url("Unsubscribe: mailto:unsubscribe@brand.test")).toBeNull();
    expect(url("Unsubscribe: javascript://brand.test/%0aalert(1)")).toBeNull();
    expect(url("Unsubscribe: ftp://brand.test/unsubscribe")).toBeNull();
    expect(url("Unsubscribe: data:text/html,https://brand.test/unsubscribe")).toBeNull();
    expect(url('<a href="javascript:alert(1)">Unsubscribe</a>')).toBeNull();
  });

  it("an insecure link even when a safe link elsewhere has nothing to do with unsubscribing", () => {
    expect(url("Unsubscribe: http://brand.test/u/1\n\nRead more: https://brand.test/blog")).toBeNull();
    expect(url("Unsubscribe: http://brand.test/u/1 View online: https://brand.test/view")).toBeNull();
  });

  it("links with a user name, a port, an IP address or a private host", () => {
    expect(url("Unsubscribe: https://brand.test@evil.test/u")).toBeNull();
    expect(url("Unsubscribe: https://user:pw@brand.test/u")).toBeNull();
    expect(url("Unsubscribe: https://brand.test:8443/u")).toBeNull();
    expect(url("Unsubscribe: https://192.168.1.1/unsubscribe")).toBeNull();
    expect(url("Unsubscribe: https://2130706433/unsubscribe")).toBeNull();
    expect(url("Unsubscribe: https://[::1]/unsubscribe")).toBeNull();
    expect(url("Unsubscribe: https://localhost/unsubscribe")).toBeNull();
    expect(url("Unsubscribe: https://router.local/unsubscribe")).toBeNull();
    expect(url("Unsubscribe: https://admin.corp.internal/unsubscribe")).toBeNull();
  });

  it("links with a backslash, which browsers read differently from how they look", () => {
    expect(url("Unsubscribe: https://brand.test\\@evil.test/u")).toBeNull();
  });

  it("a link far from the words, or in another sentence or paragraph", () => {
    expect(url("To unsubscribe, reply STOP. Visit our shop: https://shop.test/sale")).toBeNull();
    expect(url("You can unsubscribe at any time.\n\nSee the new range: https://shop.test/new")).toBeNull();
    expect(url("See https://shop.test/new today. Unsubscribe by replying to this email")).toBeNull();
    expect(url(`Unsubscribe ${"and a great deal of other text ".repeat(4)} https://shop.test/sale`)).toBeNull();
  });

  it("a link labelled as something else in a list of footer links", () => {
    expect(url("Unsubscribe | Privacy policy: https://brand.test/privacy")).toBeNull();
    expect(url("Unsubscribe · Terms https://brand.test/terms")).toBeNull();
  });

  it("a link that only has the word in its host name", () => {
    expect(url("Big deals: https://unsubscribe.evil.test/deals")).toBeNull();
  });

  it("an HTML link whose text is about something else, next to one that is not https", () => {
    expect(url('<a href="http://brand.test/u">Unsubscribe</a> <a href="https://brand.test/shop">Shop now</a>')).toBeNull();
  });

  it("an over-long link", () => {
    expect(url(`Unsubscribe: https://brand.test/u?${"a".repeat(2100)}`)).toBeNull();
  });
});

describe("unsubscribeHost", () => {
  it("returns the host of a safe link", () => {
    expect(unsubscribeHost("https://Mail.Brand.TEST/u?x=1")).toBe("mail.brand.test");
    expect(isSafeUnsubscribeUrl("https://brand.test/u")).toBe(true);
  });

  it("shows international names in punycode so look-alikes stand out", () => {
    expect(unsubscribeHost("https://аpple.test/u")).toBe("xn--pple-43d.test"); // first letter is Cyrillic
  });

  it("rejects unsafe or malformed values", () => {
    for (const bad of [null, "", "brand.test/u", "http://brand.test/u", "https:/brand.test", "https://brand.test/u v", "https://brand.test/\nu", "javascript:alert(1)", "https://brand/u", "https://brand.test:444/", "https://a@brand.test/", "https://10.0.0.1/", "https://brand.test/<script>"]) {
      expect(isSafeUnsubscribeUrl(bad)).toBe(false);
    }
  });
});

describe("address helpers", () => {
  it("reads the domain", () => {
    expect(senderDomain("News@Brand.Test")).toBe("brand.test");
    expect(senderDomain("nobody")).toBe("");
  });

  it("only allows addresses that are safe inside a rule's sender list", () => {
    expect(isBlockableAddress("news@brand.test")).toBe(true);
    expect(isBlockableAddress("a,b@brand.test")).toBe(false);
    expect(isBlockableAddress("a|b@brand.test")).toBe(false);
    expect(isBlockableAddress("@brand.test")).toBe(false);
    expect(isBlockableAddress("a b@brand.test")).toBe(false);
    expect(isBlockableAddress("news@brand")).toBe(false);
  });
});

describe("suggestSender", () => {
  const facts = { total: 12, recent: 10, archived: 11, keptByRule: 0, hasUnsubscribeLink: true };

  it("suggests a frequent sender whose mail is mostly archived, and says why", () => {
    expect(suggestSender(facts)?.reasons).toEqual([
      "10 emails in the last 30 days",
      "11 of 12 were archived",
      "No rule has kept one in your inbox",
      "Has an unsubscribe link",
    ]);
  });

  it("ranks higher volume first", () => {
    expect(suggestSender(facts)!.score).toBeGreaterThan(suggestSender({ ...facts, total: 4, recent: 3, archived: 3 })!.score);
  });

  it("suggests an unmatched frequent sender only when there is a link to act on", () => {
    expect(suggestSender({ total: 6, recent: 6, archived: 0, keptByRule: 0, hasUnsubscribeLink: true })).not.toBeNull();
    expect(suggestSender({ total: 6, recent: 6, archived: 0, keptByRule: 0, hasUnsubscribeLink: false })).toBeNull();
  });

  it("does not suggest rare senders or ones a rule keeps", () => {
    expect(suggestSender({ ...facts, total: 2, recent: 2, archived: 2 })).toBeNull();
    expect(suggestSender({ total: 5, recent: 1, archived: 5, keptByRule: 0, hasUnsubscribeLink: true })).toBeNull();
    expect(suggestSender({ total: 9, recent: 9, archived: 0, keptByRule: 9, hasUnsubscribeLink: true })).toBeNull();
  });
});
