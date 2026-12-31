import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppDecisions } from "@/components/mail/AppDecisions";
import type { Decision, DecisionAction, DecisionMatch } from "@/components/mail/types";

const match = (ruleName: string, extra: Partial<DecisionMatch> = {}): DecisionMatch => ({ ruleId: "r", ruleName, source: "static", reason: `Because of ${ruleName}`, confidence: null, ...extra });
const action = (id: string, extra: Partial<DecisionAction> = {}): DecisionAction => ({ id, type: "archive", params: {}, status: "applied", tier: 1, error: null, ruleName: null, note: null, runAt: null, ...extra });
const decision = (extra: Partial<Decision> = {}): Decision => ({ id: "dec 1", messageId: "m1", matches: [], reason: "Nothing fitted", status: "no_match", createdAt: "2026-01-01T10:00:00Z", actions: [], ...extra });
const render = (decisions: Decision[]) => renderToStaticMarkup(createElement(AppDecisions, { decisions, messages: [] }));

describe("what the app did on a conversation", () => {
  it("shows every matching rule, whose action is whose, and when a later one is due", () => {
    const html = render([decision({
      status: "scheduled", matches: [match("Receipts"), match("Tidy", { source: "model", confidence: 0.83 })],
      actions: [action("a", { type: "label", params: { label: "Paid" }, ruleName: "Receipts" }), action("b", { status: "scheduled", ruleName: "Tidy", runAt: "2026-02-03T10:00:00Z" })],
    })]);
    for (const text of ["2 rules", "1 scheduled", "Rule “Receipts”", "Because of Receipts", "Rule “Tidy”", "83% sure", "Label “Paid”", "from “Tidy”", "Scheduled", "2026-02-03", 'href="/activity/dec%201"']) expect(html).toContain(text);
  });

  it("says why an action did not happen, and prints hostile names as text", () => {
    const html = render([decision({
      status: "awaiting_approval", matches: [match("<img src=x onerror=alert(1)>")],
      actions: [action("a", { status: "awaiting_approval", note: "This rule always asks" }), action("b", { status: "failed", error: "<script>alert(1)</script>" }), action("c", { note: "ok" })],
    })]);
    expect(html).toContain("This rule always asks");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toMatch(/<(img|script)\b/);
    expect(html).not.toContain(">ok<");
  });

  it("says so when no rule matched, or none has looked", () => {
    expect(render([decision()])).toContain("No rule matched");
    expect(render([])).toContain("have not looked");
  });
});
