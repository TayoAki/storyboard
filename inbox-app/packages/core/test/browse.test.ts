import { describe, expect, it } from "vitest";
import { browseLabel, checkBrowseAddress, ruleOnBrowse, type BrowseAction } from "../src";

const at = { host: "shop.test", typingAllowed: false };
const rule = (action: BrowseAction, role = "button", name = "", context = at) => ruleOnBrowse(action, { role, name }, context).verdict;
const click: BrowseAction = { type: "click", ref: "e1" };
const type = (text: string, enter = false): BrowseAction => ({ type: "type", ref: "e1", text, enter });

describe("checkBrowseAddress", () => {
  it("reads ordinary addresses as https", () => {
    expect(checkBrowseAddress("example.com/a?b=c#d")).toMatchObject({ ok: true, url: "https://example.com/a?b=c#d" });
    expect(checkBrowseAddress("http://example.com")).toMatchObject({ ok: true, url: "https://example.com/" });
  });
  it("refuses everything that is not a public page", () => {
    for (const bad of ["", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "https://localhost", "localhost:3000", "https://127.0.0.1", "https://2130706433", "https://0x7f.1", "https://[::1]/", "https://10.0.0.1/", "https://db.internal", "https://a@b.com", "https://example.com:8080", "https://metadata", "chrome://settings", "https://exa mple.com"]) {
      expect(checkBrowseAddress(bad), bad).toMatchObject({ ok: false });
    }
  });
});

describe("ruleOnBrowse", () => {
  it("looks around freely", () => {
    expect(rule(click, "link", "Opening hours")).toBe("go");
    expect(rule(click, "button", "Accept all cookies")).toBe("go");
    expect(rule(click, "button", "Show more results")).toBe("go");
    expect(rule(click, "tab", "Prices")).toBe("go");
    expect(rule(type("blue shoes", true), "searchbox", "Search the shop")).toBe("go");
    expect(rule({ type: "scroll", direction: "down" })).toBe("go");
  });
  it("asks before anything that could commit to something", () => {
    for (const name of ["Buy now", "Pay €20", "Unsubscribe", "Submit", "Send message", "Sign in", "Create account", "Delete", "Confirm booking", "Checkout", "I agree", "Blorp", ""]) expect(rule(click, "button", name), name).toBe("ask");
    expect(rule(click, "link", "Unsubscribe from this list")).toBe("ask");
    expect(rule(type("Sam"), "textbox", "First name")).toBe("ask");
  });
  it("lets typing continue on a site once allowed, but sending with Enter asks each time", () => {
    const allowed = { host: "shop.test", typingAllowed: true };
    expect(rule(type("Sam"), "textbox", "First name", allowed)).toBe("go");
    expect(rule(type("Sam", true), "textbox", "First name", allowed)).toBe("ask");
  });
  it("never types secrets, even when allowed", () => {
    const allowed = { host: "shop.test", typingAllowed: true };
    for (const name of ["Password", "Card number", "CVV", "Security code", "One-time code", "Social Security number", "API key"]) expect(rule(type("x"), "textbox", name, allowed), name).toBe("refuse");
    expect(rule(type("4242 4242 4242 4242"), "textbox", "Notes", allowed)).toBe("refuse");
    expect(rule(type("4242424242424242"), "searchbox", "Search", allowed)).toBe("refuse");
  });
  it("refuses a step on something that is gone, and a private address", () => {
    expect(ruleOnBrowse(click, null, at).verdict).toBe("refuse");
    expect(ruleOnBrowse({ type: "open", url: "https://192.168.1.1" }, null, at).verdict).toBe("refuse");
  });
  it("shows what is typed in full enough to judge, without hidden characters", () => {
    const ruling = ruleOnBrowse(type("hello\u202Eolleh"), { role: "textbox", name: "Message" }, at);
    expect(ruling).toMatchObject({ verdict: "ask", question: "Type “helloolleh” into “Message” on shop.test?" });
    expect(browseLabel({ type: "open", url: "https://example.com/x" }, null)).toBe("Open example.com");
  });
});
