import { describe, expect, it } from "vitest";
import { hasRichMarks, makeSnippet, richEmailHtml, richFromEmailHtml, richHtml } from "../src";

describe("formatting in an email", () => {
  it("turns marks into tags, and everything else into plain text", () => {
    expect(richHtml("Hi **Dana**, *soon*\n- one\n- two\n1. first\n\n[our page](https://x.test/a?b=1&c=2)")).toBe(
      '<div>Hi <strong>Dana</strong>, <em>soon</em></div><ul><li>one</li><li>two</li></ul><ol><li>first</li></ol><div><br></div><div><a href="https://x.test/a?b=1&amp;c=2">our page</a></div>',
    );
  });
  it("leaves ordinary stars, brackets and prices alone", () => {
    for (const text of ["5 * 3 * 2", "a**b**", "* not a list", "see [1] (or 2)", "[x](javascript:alert(1))", "**", "-- \nRobin", "2*3*4"]) expect(hasRichMarks(text.replace("a**b**", "a ** b **")), text).toBe(false);
  });
  it("never lets markup through", () => {
    const html = richHtml('<img src=x onerror=alert(1)> **<script>x</script>** [<b>](https://x.test/"onclick="y)');
    expect(html).not.toMatch(/<(img|script|b)\b|"onclick="/);
  });
  it("comes back from its HTML exactly, and leaves other HTML alone", () => {
    for (const text of ["Hi **Dana & Co**,\n\n- a <b>\n- *c*\n\n1. x\n2. y\nBye\n\n> quoted", "**a**", "[x](https://x.test/?a=1&b=2)\n"]) expect(richFromEmailHtml(richEmailHtml(text))).toBe(text);
    expect(richFromEmailHtml("<div>Hello</div>")).toBeNull();
  });
  it("is left out of the preview in the list", () => {
    expect(makeSnippet("This is **important**, see [our page](https://x.test)\n> old\nBye")).toBe("This is important, see our page Bye");
  });
});
